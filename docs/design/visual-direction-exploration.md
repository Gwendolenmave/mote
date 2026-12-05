# Mote — Visual Direction & Demo Presentation Exploration

> **Status:** implemented visual direction / historical design rationale for the v0.1 flagship frontend  
> **Purpose:** record the visual decisions behind the current `web/` showcase, mascot set, wordmarks, palette, and Greek-material motif library.  
> **Current implementation:** `web/index.html`, `web/styles.css`, and `web/assets/` are the shipping reference. This document explains how that visual language was reached; it is no longer a pending prototype brief.

## 1. Core visual idea

Mote should feel like a **small living thing that grew out of clay, dust, paper, and memory**.

The intended atmosphere is not “ancient Greek themed software” and not a museum interface. It is:

- modern, quiet product UI;
- generous editorial whitespace;
- simple hand-drawn line work;
- lightly retro / archaeological material cues;
- restrained Greek ornament used as a secondary visual language;
- a tiny mascot that makes the system feel alive without turning the product into a cartoon.

A useful shorthand is:

> **modern UI + ancient material memory**

References discussed during exploration include early Notion illustration language, early Claude’s editorial warmth, and HEYTEA’s loose minimal line-art sensibility. These are mood references only; Mote should develop its own recognizable visual system rather than imitate any one brand.

## 2. Relationship to Delos

Mote can inherit a small amount of visual DNA from the earlier Delos public frontend exploration without copying its interface.

That Delos design used two themes named after Greek pottery traditions:

- **black-figure** — warm plaster / paper / linen / marble surfaces with graphite text;
- **red-figure** — deep brown-black ground with warm ivory text.

Its historical token vocabulary included:

- plaster
- paper
- linen
- marble
- graphite
- ash
- dust
- bronze
- laurel
- lamp

This lineage is useful because Mote originates from the same broader design world, but Mote should be lighter, friendlier, simpler, and more playful.

### Historical Delos color references

Light / black-figure direction:

| Token | Reference |
| --- | --- |
| plaster | `#F4F2EC` |
| paper | `#FBFAF6` |
| graphite | `#24231F` |
| ash | `#4C4A43` |
| dust | `#6B6860` |
| laurel | `#666C58` |
| bronze | `#A08C5E` |
| lamp | `#7F6126` |

Dark / red-figure direction:

| Token | Reference |
| --- | --- |
| ground | `#16140F` |
| paper | `#1E1B15` |
| warm text | `#ECD7AD` |
| laurel | `#98A084` |
| bronze | `#A58C5C` |
| lamp | `#D9A558` |

These are references, not frozen Mote tokens.

## 3. Current Mote palette direction

The current preferred family keeps the Delos lineage but softens it for the new product.

### Working palette

| Role | Working color | Intent |
| --- | --- | --- |
| warm paper | `#F4F0E7` | primary background; warm, not yellow |
| ink | `#2F2922` | primary line art / text |
| laurel | `#7E8467` | life, growth, active state |
| terracotta | `#B8744F` | clay, origin, material memory |
| lamp | `#C39442` | insight, attention, discovery |
| aged line | `#B7A98D` | secondary rules / decorative lines |

A useful semantic rule:

- **green = alive / growing / active**
- **terracotta = origin / clay / material**
- **gold = something happened / insight / attention**

The product should remain mostly neutral. Accent colors should appear sparingly.

## 4. Mascot: the Mote

The mascot is a central part of the current direction.

### Base form

- a small fluffy round puff / dust mote;
- intentionally **thick black line work**;
- simplified, hand-drawable silhouette;
- slightly irregular rather than geometrically perfect;
- minimal face;
- usually no mouth;
- eyes should remain extremely simple;
- no complex limbs or character-body anatomy.

The goal is not a polished corporate mascot. It should feel like a tiny thing someone could doodle in the margin of a notebook.

A useful conceptual reference is the feeling of a small soot-like creature from an animated fantasy world: tiny, strange, alive, and almost particulate — but Mote should remain visually original.

### The ahoge / antenna is the main expression system

The long strand above the body is the key recognisable feature.

The body should remain mostly stable while the strand changes shape to express state.

Current sketch directions include:

- **neutral** — long relaxed curve;
- **curious** — question-mark-like curl;
- **thinking** — tight spiral;
- **sleepy / low-energy** — strand droops all the way down;
- **happy** — strand becomes a heart-like loop;
- **idea** — leaf / growth element becomes luminous;
- **shocked** — strand becomes angular / abrupt;
- **special states** — leaf may bloom into a flower or other restrained motif.

### Laurel leaf

A small laurel-like leaf is currently the strongest secondary symbol.

It can:

- sit at or near the tip of the strand;
- carry the laurel green accent;
- glow during discovery / idea states;
- change or bloom in special emotional states;
- connect Mote’s botanical “growth” language with the light Greek reference.

The leaf should feel native to the character, not pasted on as decoration.

## 5. Line-art rules

The current mascot sketch intentionally uses thick lines. Refinement should **not** turn it into thin corporate vector art.

Desired SVG treatment:

- thick rounded strokes;
- rounded joins / caps;
- smooth enough for production use while preserving hand-drawn character;
- slight asymmetry is allowed;
- no glossy gradients;
- no complex shading;
- no excessive micro-detail;
- silhouette must remain readable at small sizes.

The refined asset should remain easy to animate as SVG paths.

## 6. Greek influence: light, not literal

Greek influence should appear as a quiet texture rather than a theme park.

Good uses:

- short meander / Greek-key fragments;
- tiny geometric pottery bands;
- sparse laurel marks;
- thin terracotta rules;
- occasional pottery silhouettes or fragments;
- line decorations that appear only at transitions, section edges, or in hero illustrations.

Avoid:

- full classical columns everywhere;
- heavy marble textures;
- gold-on-black luxury styling;
- dense ornamental borders on every card;
- anything that resembles a Greek restaurant menu or museum gift-shop packaging.

A practical rule:

> Greek ornament should be approximately **5% of the visual language**, not the interface structure.

## 7. Frontend style

The interface should stay modern and legible.

### Layout

- generous whitespace;
- clear editorial hierarchy;
- thin, restrained cards;
- low visual chrome;
- calm rhythm rather than dashboard density;
- sections should feel like pages / notes / slips of paper rather than app panels.

### Cards

- warm paper backgrounds;
- 1px quiet borders;
- little or no shadow;
- modest corner radius;
- large internal padding;
- sparse labels;
- one accent color at a time.

### Typography

Working direction:

- modern sans-serif for product UI and functional text;
- restrained serif for titles, brand moments, or editorial annotations;
- EB Garamond remains a plausible reference because of the Delos lineage, but typography is not final.

The interface should feel contemporary even when a serif appears.

## 8. Ornament as interaction language

The Greek motifs can do more than decorate.

One promising idea is to let Mote’s long strand extend into the interface:

- a loose line becomes a connector between memory cards;
- the line briefly resolves into a meander pattern;
- the pattern relaxes back into an organic curve;
- a leaf grows or glows when a memory / interest is activated.

This lets the visual identity participate in interaction rather than sitting on top of the product as branding.

## 9. Motion language

Motion should be small, soft, and legible.

Examples:

- the strand slowly changes curvature;
- the laurel leaf tilts or lights up;
- a Mote peeks over a card edge;
- a connector line grows between two cards;
- a tiny dust / clay particle drifts into place;
- an idea state produces a short lamp-colored pulse.

Avoid bouncy generic SaaS animation, excessive spring physics, or flashy AI effects.

## 10. Product demo / hackathon presentation direction

The visual presentation should support the core product story rather than become decoration.

A preferred demo narrative remains:

1. one AI knows the user;
2. another AI does not;
3. Mote carries the relevant context across;
4. the second AI can continue naturally;
5. Mote keeps growing through memory, interests, and lifecycle.

### Visual treatment

Use a calm side-by-side or card-based scene rather than a technical architecture diagram.

Possible sequence:

- Model A card;
- a tiny Mote appears;
- memory / interest cards are gathered;
- a line or strand carries them across;
- Model B card opens;
- the same Mote peeks out from behind it;
- the laurel leaf lights up.

The key visual idea is:

> **Your AI changed. You didn’t.**

Mote should make continuity visible without requiring a long technical explanation.

## 11. Product / brand personality

Mote should feel:

- quiet;
- clever;
- warm;
- slightly strange;
- handmade but not messy;
- old enough to have memory;
- modern enough to be software;
- playful without becoming childish.

A useful phrase during the exploration was:

> **a little thing that remembers**

That phrase is retained here as design provenance, not as the shipping tagline.
The v0.1 flagship uses **All AIs are my AIs.** as its product headline and
**Your AI changes. You remain.** as the continuity line.

## 12. What to avoid

Do not drift toward:

- blue-purple AI gradients;
- glassmorphism;
- glowing cyber spheres;
- generic “AI startup” visual language;
- dense admin dashboards;
- over-polished geometric mascot art;
- over-decorated Greek revival styling;
- bright rainbow states;
- excessive shadows;
- every component having its own accent color.

## 13. Implemented reference

The v0.1 flagship frontend has now implemented the direction explored above:

- a production SVG mascot state set: neutral, curious, thinking, sleepy, idea, happy, shocked, and bloom;
- the warm paper / ink / laurel / terracotta / lamp palette;
- the canonical Mote wordmark family;
- restrained Greek motifs, stamps, surfaces, and Swiss/Bauhaus editorial geometry;
- the story-first landing/demo flow and local owner console in `web/`.

Future visual work may refine motion, responsive behavior, or additional product surfaces, but the repository should treat the current `web/` implementation as the reference rather than reading this document as an unfinished design checklist.

---

This file is intentionally kept as design provenance: it explains the reasoning behind the implemented visual system without turning aesthetic exploration into a runtime specification.
