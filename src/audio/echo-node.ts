import workletUrl from './echo-worklet?worker&url';
import { outputBus } from './output-bus';

const modules = new WeakMap<AudioContext, Promise<void>>();
export interface EchoNode {
  node: AudioWorkletNode;
  calibrate(ms: number): void;
  dispose(): void;
}

/** Worklet support is optional; fall back to browser AEC plus the old filters.
 * Do not delay the mic indefinitely if the module is unavailable offline. */
export async function connectEcho(context: AudioContext, source: AudioNode): Promise<EchoNode | undefined> {
  if (!context.audioWorklet || typeof AudioWorkletNode === 'undefined') return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let node: AudioWorkletNode | undefined, bus: GainNode | undefined, sink: GainNode | undefined;
  const dispose = () => {
    if (!node) return;
    try { source.disconnect(node); } catch { /* already disconnected */ }
    try { bus?.disconnect(node); } catch { /* already disconnected */ }
    try { node.disconnect(); sink?.disconnect(); node.port.close(); } catch { /* context closed */ }
  };
  try {
    let module = modules.get(context);
    if (!module) {
      module = context.audioWorklet.addModule(workletUrl);
      modules.set(context, module);
      void module.catch(() => modules.delete(context));
    }
    await Promise.race([module, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Echo worklet unavailable')), 800);
    })]);
    node = new AudioWorkletNode(context, 'chorus-feedforward-echo', {
      numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1,
      channelCountMode: 'explicit', channelInterpretation: 'speakers',
    });
    bus = outputBus(context);
    sink = context.createGain();
    sink.gain.value = 0;
    // A silent sink keeps the worklet pulled on browsers that suspend an
    // analysis-only branch. It can never monitor the microphone audibly.
    source.connect(node, 0, 0);
    bus.connect(node, 0, 1);
    node.connect(sink);
    sink.connect(context.destination);
    const connected = node;
    return { node: connected, calibrate(ms) { connected.port.postMessage({ calibrationMs: ms }); }, dispose };
  } catch { dispose(); return undefined; }
  finally { clearTimeout(timer); }
}
