// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT
//
// Who may read the images of a file in the user's document library, as a host says it beside a
// query (`library_files`). The rules are gaia.llm.library_files' in the Python core.

#pragma once

#include <optional>
#include <string>
#include <vector>

#include <gaia/types.h>

namespace gaia {

/// Why an image stayed unread, in the words of the `images_unread` contract.
constexpr const char* kNotPicked = "not_picked";  // its reader isn't the one picked in Settings
constexpr const char* kFileRule = "file_rule";    // the file was added for another reader
constexpr const char* kMaybe = "maybe";           // GAIA can't tell which rule the file has

/// A model outside this computer that would read an image.
struct ImageReader {
    std::string key;      // what a yes to it is kept under (reader_name); "" matches no file's reader
    std::string name;     // who runs it, as it reads mid-sentence; "" when GAIA can't tell
    bool picked = false;  // it is the image model picked in Settings now
};

/// `provider` as Agent::resolveCloudProvider gives it. Reads config.json on every call; one that
/// can't be read picks no model and names no added provider.
ImageReader imageReaderFor(const std::string& modelId, const std::string& provider);

/// The image model picked in Settings (`vision_model`), or "". Throws when config.json can't be read.
std::string savedImageModel();

class LibraryFiles {
public:
    /// {"complete": bool, "files": [{"path", "image_reader", "sha256"}]}. Anything missing or not
    /// understood keeps images on this computer.
    static LibraryFiles fromJson(const json& told);

    /// Why the image at `path`, whose content hashes to `sha256`, may not go to `reader`; "" when it may.
    /// A file is matched by path, through links, and by content, and every entry that matches has to
    /// let it go.
    std::string keeps(const std::string& path, const std::string& sha256, const ImageReader& reader) const;

    /// False only for a whole list with no files in it.
    bool holdsAny() const { return !complete_ || !files_.empty(); }

private:
    struct File {
        std::string path;
        enum { Named, Unnamed, Unclear } reader = Unclear;
        std::string named;
        std::string sha256;  // "" when missing or malformed
    };
    static std::string rule(const File& file, const std::string& sha256, const ImageReader& reader);

    bool complete_ = false;
    std::vector<File> files_;
};

}  // namespace gaia
