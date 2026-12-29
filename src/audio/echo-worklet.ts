import { FeedforwardEcho } from './echo-dsp';
declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; }
declare function registerProcessor(name: string, ctor: typeof AudioWorkletProcessor): void;

class EchoProcessor extends AudioWorkletProcessor {
  private readonly echo = new FeedforwardEcho(sampleRate);
  constructor() {
    super();
    this.port.onmessage = event => {
      const ms = event.data?.calibrationMs;
      if (typeof ms === 'number' && Number.isFinite(ms)) this.echo.calibrate(ms);
    };
  }
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const output = outputs[0]?.[0];
    if (!output) return true;
    const mic = inputs[0]?.[0];
    if (!mic) { output.fill(0); return true; }
    this.echo.process(mic, inputs[1]?.[0], output);
    return true;
  }
}
registerProcessor('chorus-feedforward-echo', EchoProcessor);
