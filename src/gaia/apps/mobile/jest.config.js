// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

const moduleNameMapper = {
    '^@/(.*)$': '<rootDir>/src/$1',
    '^@webui/(.*)$': '<rootDir>/../webui/src/$1',
    // The same aliases as metro.config.js.
    '^#default-font/(.*)$': '<rootDir>/node_modules/@mathjax/mathjax-tex-font/cjs/$1',
    '^micromark-extension-math$': '<rootDir>/node_modules/micromark-extension-math/lib/syntax.js',
    '^lucide-react$': 'lucide-react-native',
};

// The Markdown parser and its helpers ship ESM only, so Babel has to compile them.
const ESM_ONLY = [
    'unified', 'bail', 'trough', 'devlop', 'vfile', 'is-plain-obj', 'remark-', 'micromark', 'mdast-',
    'unist-', 'decode-named-character-reference', 'character-entities', 'ccount', 'escape-string-regexp',
    'markdown-table', 'zwitch', 'longest-streak',
];

const transformIgnorePatterns = [
    `/node_modules/(?!(.pnpm|react-native|@react-native|@react-native-community|expo|@expo|@expo-google-fonts|react-navigation|@react-navigation|@sentry/react-native|native-base|standard-navigation|${ESM_ONLY.join('|')}))`,
    '/node_modules/react-native-reanimated/plugin/',
    '/node_modules/@react-native/babel-preset/',
];

const project = (preset) => ({
    displayName: preset,
    preset: `jest-expo/${preset}`,
    // The web project can't load react-native-svg; the drawing isn't what its tests check.
    moduleNameMapper: preset === 'web' ? { ...moduleNameMapper, '^react-native-svg$': '<rootDir>/src/test-support/svgStub.js' } : moduleNameMapper,
    // Web UI files imported through @webui resolve their packages here, as Metro does; webui may have no node_modules of its own.
    modulePaths: ['<rootDir>/node_modules'],
    setupFiles: ['<rootDir>/jest.setup.js', ...(preset === 'ios' ? ['<rootDir>/jest.setup.ios.js'] : [])],
    transformIgnorePatterns,
    testMatch: ['<rootDir>/src/**/*.test.{ts,tsx}'],
    // Sheets are native-only (no BackHandler or native gesture module on web), and the component test renderer can't mount react-native-web's DOM.
    testPathIgnorePatterns: preset === 'web' ? ['web', '/node_modules/', '/SheetHost\\.test\\.tsx$', '/SheetFocus\\.native\\.test\\.tsx$', '/SheetScroll\\.test\\.tsx$', '/SheetCompact\\.native\\.test\\.tsx$', '/SheetBlur\\.test\\.tsx$', '/Markdown\\.test\\.tsx$', '/PermissionPrompt\\.test\\.tsx$', '/QuestionCard\\.test\\.tsx$', '/AutomationBubble\\.native\\.test\\.tsx$', '/UserBubble\\.test\\.tsx$', '/useMessageActions\\.test\\.tsx$', '/ChatHeader\\.test\\.tsx$', '/ChatScreen\\.test\\.tsx$', '/streamRenders\\.test\\.tsx$', '/ChatScreen\\.queueRestore\\.test\\.tsx$', '/ChatScreen\\.queueOffline\\.test\\.tsx$', '/ChatScreen\\.starting\\.test\\.tsx$', '/ChatScreen\\.docsRoom\\.native\\.test\\.tsx$','/useMessageActions\\.replying\\.test\\.tsx$', '/ChatPrompts\\.test\\.tsx$', '/SessionPanel\\.test\\.tsx$', '/ContextSection\\.test\\.tsx$', '/MemoryScreen\\.test\\.tsx$', '/DocumentsScreen\\.test\\.tsx$', '/FilePreview\\.test\\.tsx$', '/panes/Model\\.test\\.tsx$', '/SetupFooter\\.test\\.tsx$', '/NpuNotReady\\.test\\.tsx$', '/KeyScreen\\.test\\.tsx$', '/ReadyStep\\.test\\.tsx$', '/SetupGate\\.test\\.tsx$', '/PlanChecklist\\.test\\.tsx$', '/PlanTicks\\.native\\.test\\.tsx$', '/FlagshipAgentBanner\\.test\\.tsx$', '/ModelRestoreNotice\\.test\\.tsx$', '/AnswerFooter\\.test\\.tsx$', '/ReplyErrors\\.test\\.tsx$', '/ModelMenu\\.test\\.tsx$', '/DotGrid\\.native\\.test\\.tsx$', '/NewChatScenes\\.native\\.test\\.tsx$', '/NewChatScreen\\.native\\.test\\.tsx$', '/NewChatScreen\\.starting\\.native\\.test\\.tsx$', '/QuickTour\\.native\\.test\\.tsx$', '/AgentRecovery\\.native\\.test\\.tsx$', '/ScreenHeader\\.native\\.test\\.tsx$', '/AppDrawer\\.native\\.test\\.tsx$', '/MemoryTabs\\.native\\.test\\.tsx$', '/FailedTurnCard\\.native\\.test\\.tsx$', '/ConnectorRetryApi\\.native\\.test\\.tsx$', '/Markdown\\.math\\.test\\.tsx$', '/libraryStack\\.native\\.test\\.tsx$', '/settingsReturn\\.native\\.test\\.tsx$', '/ResourceStrip\\.native\\.test\\.tsx$', '/SettingsListScreen\\.native\\.test\\.tsx$', '/settingsSearch\\.native\\.test\\.ts$', '/rowTitles\\.native\\.test\\.ts$', '/DocumentScenes\\.native\\.test\\.tsx$', '/PlanAgentUntested\\.native\\.test\\.tsx$', '/PlanContinue\\.native\\.test\\.tsx$', '/setup/a11y\\.native\\.test\\.tsx$', '/Model\\.pinned\\.native\\.test\\.tsx$', '/Model\\.serverDown\\.native\\.test\\.tsx$', '/ModelsScreen\\.native\\.test\\.tsx$', '/ToolStepRow\\.native\\.test\\.tsx$', '/LibraryDocuments\\.native\\.test\\.tsx$', '/AgentChoice\\.native\\.test\\.tsx$', '/useMicAccess\\.native\\.test\\.tsx$', '/galleryScenes\\.native\\.test\\.tsx$', '/PairLater\\.native\\.test\\.tsx$', '/DocumentsLoadStates\\.native\\.test\\.tsx$', '/SkillsLoadStates\\.native\\.test\\.tsx$', '/PairRoute\\.native\\.test\\.tsx$', '/pairing/devScenes\\.native\\.test\\.tsx$', '/offlineTasksBundle\\.native\\.test\\.ts$', '/drawerDiag\\.privacy\\.native\\.test\\.tsx$', '/offline/devScenes\\.native\\.test\\.tsx$', '/ConnectionBanner\\.native\\.test\\.tsx$', '/devPermissionScene\\.native\\.test\\.tsx$', '/waitingChoices\\.native\\.test\\.tsx$', '/startMode\\.native\\.test\\.tsx$', '/usePageSwitches\\.native\\.test\\.ts$', '/WaitingMessagesHost\\.native\\.test\\.tsx$', '/waitsForPc\\.native\\.test\\.tsx$', '/underStartScreen\\.native\\.test\\.tsx$', '/newChatPcAway\\.native\\.test\\.tsx$', '/unreachable/devScenes\\.native\\.test\\.tsx$', '/unreachableSign\\.native\\.test\\.tsx$', '/reduceMotionFades\\.native\\.test\\.tsx$', '/pcAway\\.native\\.test\\.tsx$', '/awayControls\\.native\\.test\\.tsx$', '/NeedsPc\\.native\\.test\\.tsx$', '/demoIsolation\\.test\\.ts$', '/demoWaiting\\.native\\.test\\.ts$', '/Notifications\\.demo\\.native\\.test\\.tsx$', '/demoEverywhere\\.native\\.test\\.tsx$', '/demoKeepsNothing\\.native\\.test\\.tsx$', '/AttachRefusals\\.native\\.test\\.tsx$', '/demo/AppSession\\.native\\.test\\.tsx$', '/demo/rootLayout\\.native\\.test\\.tsx$', '/groupAMotion\\.native\\.test\\.tsx$', '/imageCard\\.native\\.test\\.tsx$', '/PermissionPrompt\\.(a11y|args|drawn|end|entering|hint|lead|page|pinned|reach|shown|space|touchTime|warnings)\\.native\\.test\\.tsx$', '/usePermissionPrompt\\.native\\.test\\.tsx$', '/permission/reconnect\\.native\\.test\\.tsx$', '/VoiceMode\\.native\\.test\\.tsx$', '/lostModel\\.native\\.test\\.tsx$', '/RetiredModelNotice\\.native\\.test\\.tsx$', '/ModelNotices\\.native\\.test\\.tsx$', '/NoticeArea\\.native\\.test\\.tsx$', '/drawerBrand\\.native\\.test\\.tsx$', '/oneAgent\\.native\\.test\\.tsx$', '/stepNames\\.native\\.test\\.tsx$', '/ModelInUse\\.native\\.test\\.tsx$'] :['/node_modules/'],
});

module.exports = {
    projects: [project('ios'), project('android'), project('web')],
};
