# Acoustic kit

Groove should sound like a recorded drum kit when a student presses Play in the editor or in an embed. Use the same Big Rusty Drums recordings as Groove House. The original CC0 pack also has a second rack tom, a pedal hi-hat and separate soft and hard strokes.

- Ship short, level-matched mono WAV files with the site. Document their source and license alongside the recordings.
- Unlock audio during the gesture. Decode only the sounds needed for this groove before starting the transport. Reuse buffers, let the user stop during loading and offer a retry if a file fails.
- Use the transport clock for each attack. Keep flams as two scheduled strokes so the grace note follows the tempo. Closing the hi-hat with a stick or pedal should cut off the open sound.
- Keep the existing click for count-in, metronome and MIDI Catch. Capture must work without loading the kit.
- Keep URL formats, MIDI notes, grading, tempo, repeats and notation unchanged. Kit selection and user sample uploads are out of scope.

Check the full articulation set, repeated and overlapping strokes, manual stop, natural decay, error recovery and playback from a subdirectory. Final mix decisions should also be checked on headphones and a phone speaker.
