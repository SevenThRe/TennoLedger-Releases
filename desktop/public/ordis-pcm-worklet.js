class OrdisPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = [];
    this._len = 0;
    this._chunkTarget = 2048;
  }

  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const ch = input[0];
      const copy = new Float32Array(ch.length);
      copy.set(ch);
      this._buf.push(copy);
      this._len += copy.length;
      if (this._len >= this._chunkTarget) {
        const merged = new Float32Array(this._len);
        let offset = 0;
        for (let i = 0; i < this._buf.length; i += 1) {
          merged.set(this._buf[i], offset);
          offset += this._buf[i].length;
        }
        this._buf = [];
        this._len = 0;
        this.port.postMessage(merged, [merged.buffer]);
      }
    }
    return true;
  }
}

registerProcessor('ordis-pcm-capture-processor', OrdisPcmCaptureProcessor);
