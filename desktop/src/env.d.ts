/// <reference types="vite/client" />

declare module '*.riv' {
  const src: string;
  export default src;
}

declare module '*.wasm?url' {
  const src: string;
  export default src;
}
