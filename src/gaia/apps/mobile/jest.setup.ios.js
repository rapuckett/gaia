// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

// Hermes on iOS has none of these; Node does, so without this an iPhone-only throw passes every test.
delete Intl.PluralRules;
delete Intl.RelativeTimeFormat;
delete Intl.ListFormat;
