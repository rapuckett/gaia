// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';

import { GaiaApiError } from '@/api/errors';

import { createFakeClient } from '@/api/fake';
import { GaiaClientProvider } from '@/data';
import { translator } from '@/i18n/useT';
import { ThemeProvider } from '@/ui';
import { SheetHost } from '@/ui/overlays/SheetHost';

import { SkillsBody } from './SkillsScreen';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: 'test' } } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const describeNative = Platform.OS === 'web' ? describe.skip : describe;

describeNative('Skills "How this works"', () => {
    it('is a disclosure that says whether it is open', async () => {
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({})}>
                    <ThemeProvider>
                        <SkillsBody onTry={() => undefined} />
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        const toggle = screen.getByLabelText(translator('en')('settings.model.howItWorks'));
        expect(toggle.props.accessibilityState?.expanded ?? toggle.props['aria-expanded']).toBe(false);
    });
});

describeNative('Skills inline add field', () => {
    it('reads the pasted link in the add sheet from the inline field, with no full-width Add skills button', async () => {
        const link = 'https://github.com/acme/skills';
        const client = createFakeClient({
            linkPreview: () => ({ link, source: 'acme/skills', pin: 'abc', warning: '', skills: [{ name: 'docs-lookup', description: 'Look up docs.', path: 'docs-lookup', has_code: false, permissions: [], permissions_unreadable: false, verdict: 'ALLOW', findings: [], installed: false, update: false }] as never }),
        });
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <SheetHost>
                            <SkillsBody onTry={() => undefined} />
                        </SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        const field = screen.getByLabelText('Link to a skill or skills library');
        expect(field.props.placeholder).toBeTruthy();
        fireEvent.changeText(field, link);
        await waitFor(() => expect(screen.getByTestId('skills-link-field').props.value).toBe(link));
        await fireEvent.press(screen.getByTestId('skills-add'));
        expect(await screen.findByText('docs-lookup')).toBeTruthy();
    });

    it('Read link with the field empty says what to paste, and opens no sheet', async () => {
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={createFakeClient({})}>
                    <ThemeProvider>
                        <SheetHost>
                            <SkillsBody onTry={() => undefined} />
                        </SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        await fireEvent.press(screen.getByTestId('skills-add'));
        expect(await screen.findByText(translator('en')('formNeed.skillsLink'))).toBeTruthy();
        expect(screen.queryByText('docs-lookup')).toBeNull();
    });

    describe('description fold', () => {
        const text = 'Work with GitHub from the terminal: issues, pull requests, releases and checks, signed in with the gh command already on this PC.';
        const lines = (n: number) => ({ nativeEvent: { lines: Array.from({ length: n }, () => ({ text: 'x' })) } });
        const mountDescription = async () => {
            const client = createFakeClient({
                skills: { skills: [{ name: 'gh-cli', description: text, version: '1', tier: null, tools: [], path: 'skills/gh-cli', source: 'agent-bundled' }], invalid: {} },
            } as never);
            await render(
                <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                    <GaiaClientProvider client={client}>
                        <ThemeProvider>
                            <SheetHost>
                                <SkillsBody onTry={() => undefined} />
                            </SheetHost>
                        </ThemeProvider>
                    </GaiaClientProvider>
                </QueryClientProvider>,
            );
            return (await screen.findAllByText(text, { includeHiddenElements: true })).find((el) => el.props.onTextLayout)!;
        };

        it('shows Show more when the text measures more than two lines, and folds it at two', async () => {
            const measure = await mountDescription();
            expect(screen.queryByText('Show more')).toBeNull();
            await fireEvent(measure, 'textLayout', lines(3));
            await fireEvent.press(await screen.findByText('Show more'));
            expect(await screen.findByText('Show less')).toBeTruthy();
        });

        it('shows no Show more when the text fits in two lines', async () => {
            const measure = await mountDescription();
            await fireEvent(measure, 'textLayout', lines(2));
            expect(screen.queryByText('Show more')).toBeNull();
        });
    });

    it("keeps the PC's reason off the suggested-libraries sentence, on its own left-to-right line", async () => {
        const client = {
            ...createFakeClient(),
            listFeaturedSkillLibraries: async () => {
                throw new GaiaApiError(500, 'index offline');
            },
        };
        await render(
            <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
                <GaiaClientProvider client={client}>
                    <ThemeProvider>
                        <SheetHost>
                            <SkillsBody onTry={() => undefined} />
                        </SheetHost>
                    </ThemeProvider>
                </GaiaClientProvider>
            </QueryClientProvider>,
        );
        const sentence = await screen.findByText('Could not load suggested libraries.');
        expect(sentence.props.children).not.toContain('index offline');
        expect(StyleSheet.flatten(screen.getByText('500 index offline').props.style)).toMatchObject({ writingDirection: 'ltr' });
    });
});
