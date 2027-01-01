// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

#include "library_files.h"

#include <algorithm>
#include <cctype>
#include <filesystem>
#include <iostream>
#include <set>

#include <gaia/lemonade_client.h>

#include "gaia_setup.h"
#include "text_util.h"

namespace fs = std::filesystem;

namespace gaia {

namespace {

bool isSha256(const std::string& s) {
    return s.size() == 64 && std::all_of(s.begin(), s.end(), [](unsigned char c) {
        return std::isdigit(c) || (c >= 'a' && c <= 'f');
    });
}

// RESERVED_IDS in gaia.llm.cloud_providers, without this_pc: their key is the id alone.
bool isBuiltIn(const std::string& provider) {
    static const std::set<std::string> ids = {"local",     "lemonade", "fireworks", "amd",  "claude", "anthropic",
                                              "openai",    "litellm",  "user",      "hybrid", "gaia", "flm"};
    return ids.count(provider) > 0;
}

std::string hostOf(const std::string& url) {
    const size_t scheme = url.find("://");
    if (scheme == std::string::npos) return "";
    std::string host = url.substr(scheme + 3);
    host = host.substr(0, host.find_first_of("/?#"));
    if (const size_t at = host.rfind('@'); at != std::string::npos) host = host.substr(at + 1);
    if (!host.empty() && host.front() == '[') {
        const size_t end = host.find(']');
        return end == std::string::npos ? "" : detail::lowerAscii(host.substr(1, end - 1));
    }
    host = host.substr(0, host.find(':'));
    while (!host.empty() && host.back() == '.') host.pop_back();
    return detail::lowerAscii(host);
}

// Where an added provider is, as provider_key writes it after '@'; "" for an address read here less
// closely than there, so that its key matches nothing.
std::string placeOf(const std::string& host) {
    const std::string local = ".localhost";
    if (host == "localhost" ||
        (host.size() > local.size() && host.compare(host.size() - local.size(), local.size(), local) == 0)) {
        return "this_pc";
    }
    if (host.empty()) return "";
    if (host.find(':') != std::string::npos) {
        if (host == "::1") return "this_pc";
        return host.size() > 4 && host[4] == ':' && (host.rfind("fc", 0) == 0 || host.rfind("fd", 0) == 0)
                   ? "local_network"
                   : "";
    }
    if (host.find_first_not_of("0123456789.") != std::string::npos) return "unplaced";
    int parts[4] = {0, 0, 0, 0};
    size_t at = 0;
    for (int i = 0; i < 4; ++i) {
        const size_t end = i < 3 ? host.find('.', at) : host.size();
        if (end == std::string::npos || end == at || end - at > 3) return "";
        const std::string part = host.substr(at, end - at);
        if (part.find('.') != std::string::npos || (part.size() > 1 && part[0] == '0')) return "";
        parts[i] = std::stoi(part);
        if (parts[i] > 255) return "";
        at = end + 1;
    }
    if (parts[0] == 127) return "this_pc";
    if (parts[0] == 10 || (parts[0] == 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] == 192 && parts[1] == 168)) {
        return "local_network";
    }
    return "";
}

std::string textIn(const json& object, const char* key) {
    const auto it = object.find(key);
    return it != object.end() && it->is_string() ? it->get<std::string>() : "";
}

}  // namespace

std::string savedImageModel() {
    const std::string picked = detail::trim(textIn(savedSettings(), "vision_model"));
    return isHybridModel(picked) ? "" : picked;
}

ImageReader imageReaderFor(const std::string& modelId, const std::string& provider) {
    ImageReader reader;
    json settings = json::object();
    bool readable = true;
    try {
        settings = savedSettings();
        const std::string picked = savedImageModel();
        reader.picked = !modelId.empty() && !picked.empty() && modelIdsMatch(picked, modelId);
    } catch (const std::exception& e) {
        readable = false;
        std::cerr << "[gaiacpp] can't tell which image model is chosen: " << e.what() << std::endl;
    }
    if (provider.empty() || provider == "cloud") {
        if (!modelId.empty()) reader.key = "model:" + modelId;
        return reader;
    }
    if (isBuiltIn(provider)) {
        reader.key = provider;
        reader.name = provider == "amd"         ? "the AMD LLM Gateway"
                      : provider == "fireworks" ? "Fireworks AI"
                      : provider == "claude"    ? "Anthropic Claude"
                      : provider == "openai"    ? "OpenAI"
                                                : provider;
        return reader;
    }
    reader.name = provider;
    if (std::all_of(provider.begin(), provider.end(), [](unsigned char c) { return std::isalpha(c); })) {
        reader.name[0] = static_cast<char>(std::toupper(static_cast<unsigned char>(reader.name[0])));
    }
    if (!readable) return reader;
    std::string place = "unplaced";
    const auto added = settings.find("cloud_providers");
    if (added != settings.end() && added->is_array()) {
        for (const json& entry : *added) {
            if (!entry.is_object() || textIn(entry, "id") != provider) continue;
            if (const std::string name = textIn(entry, "name"); !name.empty()) reader.name = name;
            place = placeOf(hostOf(textIn(entry, "base_url")));
            break;
        }
    }
    if (!place.empty()) reader.key = provider + "@" + place;
    return reader;
}

LibraryFiles LibraryFiles::fromJson(const json& told) {
    LibraryFiles out;
    if (!told.is_object()) return out;
    const auto files = told.find("files");
    if (files == told.end() || !files->is_array()) return out;
    const auto complete = told.find("complete");
    out.complete_ = complete != told.end() && complete->is_boolean() && complete->get<bool>();
    for (const json& entry : *files) {
        File file;
        if (entry.is_object()) file.path = textIn(entry, "path");
        if (file.path.empty()) {
            out.complete_ = false;
            continue;
        }
        if (const std::string sha = textIn(entry, "sha256"); isSha256(sha)) file.sha256 = sha;
        const auto reader = entry.find("image_reader");
        if (reader != entry.end() && reader->is_null()) {
            file.reader = File::Unnamed;
        } else if (reader != entry.end() && reader->is_string() && !reader->get<std::string>().empty()) {
            file.reader = File::Named;
            file.named = reader->get<std::string>();
        }
        out.files_.push_back(std::move(file));
    }
    return out;
}

std::string LibraryFiles::rule(const File& file, const std::string& sha256, const ImageReader& reader) {
    if (file.reader == File::Unclear) return kMaybe;
    if (file.reader == File::Named) {
        if (file.sha256.empty()) return kMaybe;
        if (file.sha256 == sha256) return file.named == reader.key ? "" : kFileRule;
    }
    return reader.picked ? "" : kNotPicked;
}

std::string LibraryFiles::keeps(const std::string& path, const std::string& sha256, const ImageReader& reader) const {
    const fs::path wanted = fs::u8path(path);
    for (const File& file : files_) {
        std::error_code ec;
        const bool same = file.path == path || (!file.sha256.empty() && file.sha256 == sha256) ||
                          fs::equivalent(fs::u8path(file.path), wanted, ec);
        if (!same) continue;
        if (std::string why = rule(file, sha256, reader); !why.empty()) return why;
    }
    return complete_ ? "" : kMaybe;
}

}  // namespace gaia
