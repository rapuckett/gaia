# Voice mode (#10623)

Commit b02f93c29d, except the terminal captures and picture 9.

The Agent UI pictures show the real production build and the real voice session code on the server. The microphone, the speech recognizer, the voice and the agent's replies are stand-ins, so no real speech was used. The terminal captures are drawn by the real screen code in a test, with a stand-in voice service and agent. All data is made up.

1. The mic and voice buttons on Full-featured
2. The same buttons on Fast and light
3. Dictation: the words land in the message box, and nothing is sent
4. GAIA asks before it runs a command: "Waiting for you"
5. After "Yes, go ahead.": allowed, and the command ran
6. After "No.": the step says you declined, and nothing ran
7. A step that failed keeps its error
8. On Fast and light, voice mode says it needs Full-featured and where to switch
9. `/talk` in the terminal, speaking (commit 7afd9b3172); `terminal-talk.txt` has the listening, speaking and Fast and light screens as text
