// The actual post-mix signal, including metronome and isolated references.
// One bus per physical context. A worklet can tap it without changing the
// speaker gain or connecting the microphone back to the speaker.
const buses = new WeakMap<AudioContext, GainNode>();
export function outputBus(context: AudioContext): GainNode {
  let bus = buses.get(context);
  if (!bus) {
    bus = context.createGain();
    bus.connect(context.destination);
    buses.set(context, bus);
  }
  return bus;
}
