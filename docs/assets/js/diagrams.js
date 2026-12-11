// Diagrams on the docs site: a page's ```mermaid blocks drawn as pictures by Mermaid, loaded from a
// CDN only on a page that has one. GitHub draws the same blocks itself. tools/diagrams/render.ts
// loads this same file to write the static copies in docs/media/diagrams/.
export const MERMAID = "https://cdn.jsdelivr.net/npm/mermaid@12.4.1/dist/mermaid.esm.min.mjs";

export const CONFIG = {
  startOnLoad: false,
  securityLevel: "strict",
  theme: "base",
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, Roboto, "Helvetica Neue", Arial, sans-serif',
  themeVariables: {
    darkMode: true,
    background: "#0b0b0c",
    fontSize: "15px",
    primaryColor: "#17171a",
    primaryTextColor: "#ececee",
    primaryBorderColor: "#f97316",
    secondaryColor: "#121214",
    tertiaryColor: "#121214",
    lineColor: "#a4a4ab",
    textColor: "#ececee",
    clusterBkg: "#121214",
    clusterBorder: "#3a3a40",
    edgeLabelBackground: "#0b0b0c",
    actorBkg: "#17171a",
    actorBorder: "#f97316",
    actorTextColor: "#ececee",
    actorLineColor: "#5a5a62",
    signalColor: "#a4a4ab",
    signalTextColor: "#ececee",
    labelBoxBkgColor: "#17171a",
    labelTextColor: "#ececee",
    noteBkgColor: "#17171a",
    noteTextColor: "#ececee",
    sequenceNumberColor: "#0b0b0c",
  },
  flowchart: { curve: "basis", padding: 12 },
  sequence: { mirrorActors: false, showSequenceNumbers: false },
};

/** Turn every ```mermaid block under `root` into a drawn diagram. Returns the drawn elements. */
export async function drawDiagrams(root = document) {
  const blocks = [...root.querySelectorAll(".language-mermaid")];
  if (!blocks.length) return [];
  const { default: mermaid } = await import(MERMAID);
  mermaid.initialize(CONFIG);
  const out = blocks.map(block => {
    const code = block.querySelector("code") || block;
    const div = document.createElement("div");
    div.className = "mermaid diagram";
    div.textContent = code.textContent;
    // kramdown wraps the code in a div.language-mermaid; GitHub-style markup is a bare pre > code.
    const box = block.closest("div.language-mermaid") || block.closest("pre") || block;
    box.replaceWith(div);
    return div;
  });
  await mermaid.run({ nodes: out });
  return out;
}

if (typeof document !== "undefined" && !globalThis.__noAutoDraw) drawDiagrams().catch(e => console.error("diagrams:", e));
