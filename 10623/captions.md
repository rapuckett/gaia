# Voice mode (#10623)

The Agent UI pictures use the real voice server code, with stand-ins for the microphone, the speech recognizer, the voice and the model's replies. The terminal picture is the real screen code with a stand-in voice service. All data is made up.

1. GAIA speaks the answer; the caption follows along, and the panel shows what it did
2. GAIA asks before it runs a command: the state says "Waiting for you"
3. After you say yes
4. After you say no: the step says you declined, and nothing ran
5. A step that failed keeps its error
6. On Fast and light, voice mode says how to switch
7. `/talk` in the terminal, speaking
