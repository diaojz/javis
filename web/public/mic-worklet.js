// Hands the microphone to the page in frames of 32 ms (512 samples at 16 kHz).
registerProcessor('mic', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(512); this.n = 0 }
  process([input]) {
    const x = input[0]
    if (x) for (let i = 0; i < x.length; i++) {
      this.buf[this.n++] = x[i]
      if (this.n === 512) { this.port.postMessage(this.buf); this.n = 0 }
    }
    return true
  }
})
