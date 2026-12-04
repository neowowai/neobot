/// <reference types="vite/client" />

// highlight.js 11 ships types for its main entry only; the common-languages build has the same API.
declare module "highlight.js/lib/common" {
  import hljs from "highlight.js";
  export default hljs;
}
