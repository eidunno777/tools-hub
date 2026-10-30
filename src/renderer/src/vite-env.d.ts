/// <reference types="vite/client" />

// SVG files imported as URLs via Vite's asset handling
declare module '*.svg' {
  const src: string
  export default src
}
