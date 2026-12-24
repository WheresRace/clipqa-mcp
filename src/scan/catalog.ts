// The oddity database. Each family is one kind of glitch; its axes list the forms it takes. A signature is one
// combination, e.g. "blink/white/small/1f/strong/camera". benchmarks/study injects every signature and checks
// that the scanner reports it, so nothing here is a claim without a test.

export const EXTENTS = ["tiny", "small", "medium", "large", "full"] as const;
export const DURATIONS = ["1f", "2-3f", "short", "long"] as const;
export const STRENGTHS = ["faint", "clear", "strong"] as const;
export const CONTEXTS = ["still", "objects", "camera"] as const;
export type Extent = typeof EXTENTS[number];
export type Duration = typeof DURATIONS[number] | "always";
export type Strength = typeof STRENGTHS[number];
export type Context = typeof CONTEXTS[number];
export type Severity = "blocker" | "major" | "minor";

export interface Family {
  id: string; title: string; looksLike: string; causes: string[]; check: string; severity: Severity;
  variants: readonly string[]; extents: readonly Extent[]; durations: readonly Duration[]; strengths: readonly Strength[]; contexts: readonly Context[];
}
export interface Signature { id: string; family: string; variant: string; extent: Extent; duration: Duration; strength: Strength; context: Context }

const COLOURS = ["white", "black", "grey", "red", "green", "blue", "orange", "cyan", "yellow"] as const;
const LOCAL = ["tiny", "small", "medium", "large"] as const, AREA = ["small", "medium", "large"] as const, WIDE = ["medium", "large", "full"] as const;
const DIRECTIONS = ["left", "right", "up", "down", "up-left", "up-right", "down-left", "down-right"] as const;
const ONE = ["strong"] as const, FULL = ["full"] as const, MOVING = ["objects", "camera"] as const;

export const FAMILIES: readonly Family[] = [
  { id: "flash", title: "Whole-picture flash", looksLike: "the entire picture turns one colour, or is washed by it, then returns", severity: "blocker",
    causes: ["clear colour visible because a frame was presented before the scene was drawn", "render target or camera swapped mid-frame", "full-screen overlay toggled for the wrong frame"], check: "Look at what runs on that frame: scene load, camera change, overlay show/hide.",
    variants: COLOURS, extents: FULL, durations: DURATIONS, strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "blink", title: "Something appears for a moment", looksLike: "a patch that was not there shows up briefly and vanishes", severity: "major",
    causes: ["object spawned at a default position before being placed", "wrong visibility for a frame", "particle or decal drawn with a wrong colour or size"], check: "Find what is created, shown or re-parented at that moment and place.",
    variants: COLOURS, extents: LOCAL, durations: DURATIONS, strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "dropout", title: "Something vanishes for a moment", looksLike: "an element disappears and comes back in the same place", severity: "major",
    causes: ["element destroyed and rebuilt instead of updated", "culling or LOD switch leaves a gap", "visibility toggled off and on in one update"], check: "Check for rebuild-on-update code, culling bounds and LOD swaps.",
    variants: ["panel", "text", "sprite", "icon"], extents: ["tiny", "small", "medium"], durations: DURATIONS, strengths: ["clear", "strong"], contexts: CONTEXTS },
  { id: "flicker", title: "Local flicker", looksLike: "one area alternates between two looks over and over", severity: "major",
    causes: ["two systems writing the same property every frame", "visibility or state toggling each update", "alternating draw order"], check: "Search for two writers of the same property, or a condition that flips every frame.",
    variants: ["bright-every-frame", "dark-every-frame", "colour-every-frame", "vanish-every-frame", "bright-every-few", "dark-every-few", "colour-every-few", "vanish-every-few", "bright-irregular", "dark-irregular", "colour-irregular", "vanish-irregular"], extents: LOCAL, durations: ["short", "long"], strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "strobe", title: "Whole-picture flicker", looksLike: "the brightness or tint of everything pulses quickly", severity: "blocker",
    causes: ["lighting or exposure recalculated from its own output", "post effect toggling", "auto exposure hunting"], check: "Turn off post effects and dynamic lights one at a time.",
    variants: ["bright-every-frame", "dark-every-frame", "tint-every-frame", "bright-every-few", "dark-every-few", "tint-every-few", "bright-irregular", "dark-irregular", "tint-irregular"], extents: FULL, durations: ["short", "long"], strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "zfight", title: "Surfaces fighting (z-fighting)", looksLike: "stripes or speckles swap between two surfaces while it moves or animates", severity: "major",
    causes: ["two faces at the same depth", "near plane too close for the depth precision"], check: "Separate the overlapping faces slightly or raise the camera's near plane.",
    variants: ["rows", "columns", "diagonal", "speckle", "checker"], extents: AREA, durations: ["short", "long"], strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "hitch", title: "Freeze during movement", looksLike: "everything stops for a moment, then carries on", severity: "major",
    causes: ["long frame: loading, garbage collection or heavy work on the main thread", "the same frame shown twice"], check: "Profile that moment; move loading and heavy work off the frame.",
    variants: ["catches-up", "resumes"], extents: FULL, durations: DURATIONS, strengths: ONE, contexts: MOVING },
  { id: "skip", title: "Missing frames", looksLike: "movement jumps ahead without stopping first", severity: "major",
    causes: ["dropped frames", "time step not clamped after a slow frame"], check: "Check delta-time handling and frame drops.",
    variants: ["lost-1", "lost-2", "lost-3", "lost-5"], extents: FULL, durations: ["1f"], strengths: ONE, contexts: ["camera"] },
  { id: "rewind", title: "Frames in the wrong order", looksLike: "movement steps backwards for a frame, then continues", severity: "major",
    causes: ["swapped or stale buffer presented", "interpolating toward an old network or physics state"], check: "Check buffer swap order and interpolation targets.",
    variants: ["swapped-pair", "back-1", "back-2", "back-4"], extents: FULL, durations: ["1f"], strengths: ONE, contexts: MOVING },
  { id: "tear", title: "Screen tearing", looksLike: "part of the picture is one frame behind the rest, split along a straight line", severity: "major",
    causes: ["buffer swapped while the display was reading it", "V-Sync off"], check: "Turn on V-Sync or a frame limiter; check capture settings.",
    variants: ["top-behind", "bottom-behind", "band-behind"], extents: AREA, durations: ["1f", "2-3f"], strengths: ONE, contexts: ["camera"] },
  { id: "stuck-area", title: "Part of the picture stops updating", looksLike: "one area freezes while everything around it keeps moving", severity: "major",
    causes: ["dirty-region or cached layer not refreshed", "viewport or render target not updated"], check: "Check caching, dirty flags and viewport updates for that area.",
    variants: ["rectangle", "column"], extents: AREA, durations: ["2-3f", "short", "long"], strengths: ONE, contexts: ["camera"] },
  { id: "shake", title: "Unwanted shaking", looksLike: "the whole view vibrates back and forth", severity: "major",
    causes: ["camera and target updated in a different order each frame", "physics and render rates out of step", "rounding of positions far from the origin"], check: "Update the camera after the target, once per rendered frame.",
    variants: ["horizontal", "vertical", "both"], extents: FULL, durations: ["short", "long"], strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "jump", title: "View jumps away and back", looksLike: "the whole view snaps sideways for a moment", severity: "major",
    causes: ["camera or root position reset for a frame", "layout recalculated from a wrong size"], check: "Log the camera or root position on that frame.",
    variants: DIRECTIONS, extents: FULL, durations: DURATIONS, strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "displaced", title: "Element jumps out of place", looksLike: "one element is drawn somewhere else, then back where it belongs", severity: "major",
    causes: ["layout shift while content loads", "animation starts from the wrong position", "anchor or parent changed for a frame"], check: "Check layout order, parents and the animation's first keyframe.",
    variants: DIRECTIONS, extents: AREA, durations: DURATIONS, strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "duplicate", title: "Extra copy of an element", looksLike: "a second copy of something is drawn nearby for a moment", severity: "major",
    causes: ["old instance removed a frame after the new one is added", "drawn by two cameras or layers"], check: "Check the order of create and destroy when replacing objects.",
    variants: DIRECTIONS, extents: AREA, durations: DURATIONS, strengths: ["clear", "strong"], contexts: CONTEXTS },
  { id: "resize", title: "Element changes size", looksLike: "one element is briefly too big, too small or stretched", severity: "major",
    causes: ["scale applied before layout", "scale animation starts from the wrong value", "image shown before its size is known"], check: "Check initial scale and the first keyframe.",
    variants: ["bigger", "smaller", "wider", "taller"], extents: AREA, durations: DURATIONS, strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "recolour", title: "Element in the wrong colour", looksLike: "one element keeps its shape but turns another colour for a moment", severity: "major",
    causes: ["default material shown before the real one", "hit or hover effect on the wrong target", "shared material changed by another object"], check: "Check material assignment and shared material instances.",
    variants: COLOURS, extents: AREA, durations: DURATIONS, strengths: ["clear", "strong"], contexts: CONTEXTS },
  { id: "spin", title: "Element turns the wrong way", looksLike: "one element is rotated for a moment, then correct again", severity: "major",
    causes: ["rotation interpolated the long way round", "rotation set after the object is shown"], check: "Check rotation order and angle wrapping.",
    variants: ["quarter-turn", "half-turn"], extents: AREA, durations: DURATIONS, strengths: ONE, contexts: CONTEXTS },
  { id: "cut-off", title: "Element partly cut off", looksLike: "part of an element is missing for a moment", severity: "major",
    causes: ["clipping rectangle or mask wrong for a frame", "another layer drawn on top"], check: "Check masks, clipping and draw order.",
    variants: ["left-half", "right-half", "top-half", "bottom-half"], extents: AREA, durations: DURATIONS, strengths: ONE, contexts: CONTEXTS },
  { id: "blur", title: "Goes blurry for a moment", looksLike: "detail smears and then sharpens again", severity: "minor",
    causes: ["low-resolution texture shown before the full one", "temporal smoothing reset", "depth of field or motion blur on the wrong frame"], check: "Check texture streaming and post effects at that time.",
    variants: ["soft", "sideways", "up-down"], extents: WIDE, durations: DURATIONS, strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "pixelated", title: "Goes blocky for a moment", looksLike: "the picture turns into large squares", severity: "minor",
    causes: ["resolution scale dropped", "low mip level shown", "video keyframe starved of data"], check: "Check dynamic resolution, mip streaming and capture bitrate.",
    variants: ["blocks"], extents: WIDE, durations: DURATIONS, strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "noise", title: "Burst of noise", looksLike: "grain or speckles cover an area", severity: "major",
    causes: ["uninitialised memory drawn", "shader reading a texture that is not bound", "ray-traced or dithered effect resetting"], check: "Check that every texture and buffer is bound and cleared.",
    variants: ["grey", "coloured", "speckles"], extents: WIDE, durations: DURATIONS, strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "tint", title: "Colours go wrong", looksLike: "colours shift, swap or drain, then return", severity: "major",
    causes: ["wrong colour space or channel order", "colour grading applied twice or dropped", "material swapped for a frame"], check: "Check colour grading, texture formats and material swaps.",
    variants: ["no-red", "no-green", "no-blue", "swapped", "grey", "inverted", "warm", "cool"], extents: WIDE, durations: DURATIONS, strengths: ["clear", "strong"], contexts: CONTEXTS },
  { id: "exposure", title: "Brightness goes wrong", looksLike: "an area is crushed to black, blown out to white, or clearly too dark or bright", severity: "major",
    causes: ["exposure or gamma applied twice", "light enabled or disabled for a frame", "tone mapping skipped"], check: "Check lights, exposure and tone mapping on that frame.",
    variants: ["crushed", "blown", "darker", "brighter", "washed-out", "harsh"], extents: WIDE, durations: DURATIONS, strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "mirror", title: "Picture flips", looksLike: "the picture is drawn mirrored or upside down", severity: "blocker",
    causes: ["texture coordinates or projection flipped", "negative scale for a frame"], check: "Look for a negative scale or a flipped render target.",
    variants: ["left-right", "upside-down", "rotated"], extents: FULL, durations: DURATIONS, strengths: ONE, contexts: CONTEXTS },
  { id: "zoom", title: "Size pops", looksLike: "the view is suddenly bigger or smaller, then back", severity: "major",
    causes: ["field of view or UI scale reset for a frame", "scale animation starts from the wrong value"], check: "Log field of view and scale on that frame.",
    variants: ["bigger", "smaller"], extents: FULL, durations: DURATIONS, strengths: STRENGTHS, contexts: CONTEXTS },
  { id: "line", title: "Stray line", looksLike: "a thin line crosses the picture", severity: "minor",
    causes: ["seam between tiles or viewports", "debug line left on", "texture bleeding at an edge"], check: "Check seams, tile borders and debug drawing.",
    variants: ["row-white", "row-black", "row-red", "row-green", "row-blue", "row-yellow", "column-white", "column-black", "column-red", "column-green", "column-blue", "column-yellow"], extents: ["tiny", "small"], durations: DURATIONS, strengths: ["clear", "strong"], contexts: CONTEXTS },
  { id: "bars", title: "Bars at the edge", looksLike: "a solid bar covers an edge of the picture", severity: "major",
    causes: ["viewport or window size wrong for a frame", "aspect ratio recalculated", "safe-area padding applied late"], check: "Check resize handling and viewport size.",
    variants: ["left-black", "right-black", "top-black", "bottom-black", "letterbox-black", "pillarbox-black", "left-white", "right-white", "top-white", "bottom-white", "letterbox-white", "pillarbox-white"], extents: AREA, durations: DURATIONS, strengths: ONE, contexts: CONTEXTS },
  { id: "corrupt", title: "Corrupted blocks", looksLike: "scattered squares show garbage, smears or the wrong part of the picture", severity: "blocker",
    causes: ["video decoding error", "damaged or partly uploaded texture", "graphics memory reused too early"], check: "Rule out the capture first (record again), then texture uploads.",
    variants: ["garbage", "smeared", "misplaced", "grey", "repeated"], extents: AREA, durations: DURATIONS, strengths: ["clear", "strong"], contexts: CONTEXTS },
  { id: "ghost", title: "Double image", looksLike: "an earlier picture shows through the current one", severity: "major",
    causes: ["previous frame not cleared", "temporal smoothing without motion vectors", "two cameras drawing at once"], check: "Check clear flags and temporal anti-aliasing.",
    variants: ["near", "far"], extents: FULL, durations: DURATIONS, strengths: STRENGTHS, contexts: ["camera"] },
  { id: "missing-texture", title: "Missing texture", looksLike: "a surface shows the bright magenta placeholder", severity: "blocker",
    causes: ["texture or material failed to load", "shader failed to compile"], check: "Check the log for asset and shader errors; confirm the asset path and permissions.",
    variants: ["solid", "checker"], extents: LOCAL, durations: [...DURATIONS, "always"], strengths: ONE, contexts: CONTEXTS },
  { id: "stuck-pixel", title: "Stuck pixel", looksLike: "a dot stays in place while the picture moves under it", severity: "minor",
    causes: ["stray one-pixel element", "leftover debug marker", "display or capture fault"], check: "Look for a 1px element at that position.",
    variants: ["white-1", "white-few", "black-1", "black-few", "red-1", "red-few", "green-1", "green-few", "blue-1", "blue-few"], extents: ["tiny"], durations: ["always"], strengths: ONE, contexts: ["camera"] },
];

const byId = new Map(FAMILIES.map(f => [f.id, f]));
export const family = (id: string): Family => { const f = byId.get(id); if (!f) throw new Error(`Unknown oddity family "${id}".`); return f; };

const slug = (s: Omit<Signature, "id">) => `${s.family}/${s.variant}/${s.extent}/${s.duration}/${s.strength}/${s.context}`;

let all: Signature[] | undefined;
/** Every signature, built on first use. */
export function signatures(): readonly Signature[] {
  if (all) return all;
  all = [];
  for (const f of FAMILIES) for (const variant of f.variants) for (const extent of f.extents) for (const duration of f.durations) for (const strength of f.strengths) for (const context of f.contexts) {
    const s = { family: f.id, variant, extent, duration, strength, context };
    all.push({ id: slug(s), ...s });
  }
  return all;
}
export const signatureCount = () => FAMILIES.reduce((n, f) => n + f.variants.length * f.extents.length * f.durations.length * f.strengths.length * f.contexts.length, 0);

const nearest = <T extends string>(value: T, allowed: readonly T[], order: readonly T[]): T => {
  if (allowed.includes(value)) return value;
  const at = order.indexOf(value);
  return [...allowed].sort((a, b) => Math.abs(order.indexOf(a) - at) - Math.abs(order.indexOf(b) - at))[0]!;
};

/** The closest database entry to something that was measured. */
export function closest(s: Omit<Signature, "id">): Signature {
  const f = family(s.family);
  const fixed = {
    family: f.id,
    variant: f.variants.includes(s.variant) ? s.variant : f.variants[0]!,
    extent: nearest(s.extent, f.extents, EXTENTS), duration: nearest(s.duration, f.durations, [...DURATIONS, "always"] as const),
    strength: nearest(s.strength, f.strengths, STRENGTHS), context: nearest(s.context, f.contexts, CONTEXTS),
  };
  return { id: slug(fixed), ...fixed };
}

export const extentOf = (fraction: number): Extent => fraction >= .8 ? "full" : fraction >= .18 ? "large" : fraction >= .035 ? "medium" : fraction >= .005 ? "small" : "tiny";
export const durationOf = (frames: number, fps: number): Duration => frames <= 1 ? "1f" : frames <= 3 ? "2-3f" : frames / fps <= .2 ? "short" : "long";
export const strengthOf = (value: number): Strength => value < 14 ? "faint" : value < 40 ? "clear" : "strong";

export interface SearchHit { family: string; title: string; looksLike: string; causes: string[]; check: string; severity: Severity; signatures: number; examples: string[] }

/** Plain-word search: every word must appear in the family text or in the signature id. */
export function search(query: string, limit = 5): { total: number; matches: SearchHit[] } {
  const words = query.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
  const matches: SearchHit[] = [];
  let total = 0;
  for (const f of FAMILIES) {
    const text = `${f.id} ${f.title} ${f.looksLike} ${f.causes.join(" ")}`.toLowerCase();
    const rest = words.filter(w => !text.includes(w));
    const found = signatures().filter(s => s.family === f.id && rest.every(w => s.id.includes(w)));
    if (!found.length) continue;
    total += found.length;
    matches.push({ family: f.id, title: f.title, looksLike: f.looksLike, causes: f.causes, check: f.check, severity: f.severity, signatures: found.length, examples: found.slice(0, 3).map(s => s.id) });
  }
  return { total, matches: matches.slice(0, limit) };
}
