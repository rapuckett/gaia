# Voice mode (#10623)

Commit b02f93c29d, except the terminal captures, picture 9, and pictures 14, 15 and 17 to 19.

Pictures 1 to 8 show the real production build and the real voice session code on the server. The microphone, the speech recognizer, the voice and the agent's replies are stand-ins, so they use no real speech. Pictures 10 to 19, further down, do. The terminal captures are drawn by the real screen code in a test, with a stand-in voice service and agent. All data is made up.

1. The mic and voice buttons on Full-featured
2. The same buttons on Fast and light
3. Dictation: the words land in the message box, and nothing is sent
4. GAIA asks before it runs a command: "Waiting for you"
5. After "Yes, go ahead.": allowed, and the command ran
6. After "No.": the step says you declined, and nothing ran
7. A step that failed keeps its error
8. On Fast and light, voice mode says it needs Full-featured and where to switch
9. `/talk` in the terminal, speaking (commit 7afd9b3172); `terminal-talk.txt` has the listening, speaking and Fast and light screens as text

## With real speech models

Commit b02f93c29d for pictures 10 to 13 and 16; commit 8a6b84f05e for 14, 15 and 17 to 19. Recorded synthetic speech through the real recognizer on a test PC. The recognizer, the voice, the agent, its tools and the chat model are real; only the microphone is replaced by the recordings. Chat model: Gemma-4-E4B on the CPU, because Qwen4-35B doesn't fit in the test's 14 GB memory limit. `real-speech.txt` has every check, what was said and heard, what wasn't real, and an earlier run that failed.

10. Dictation: the words appear while speaking
11. Dictation: the text waits in the message box, and nothing is sent
12. Voice mode: GAIA finds and reads a file, then speaks the answer
13. After Esc: the full answer is in the chat
14. GAIA asks aloud before it writes a file. The recognizer heard "by" for "buy"
15. After a spoken "Yes, go ahead.": allowed, and the file was written
16. After a spoken "No.": not allowed, and nothing was written
17. A second sentence, "What should I do first?", spoken while GAIA is still working on the first
18. When that turn ends, the second sentence is sent and GAIA answers it aloud
19. After Esc: both are in the chat

Pictures 17 to 19 repeat a case that failed 3 of 3 at b02f93c29d: the second sentence was heard but never answered. At 8a6b84f05e it passed 3 of 3.

Fast and light was not run with real speech.
