"use client";

import type { FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { deleteProjectDraft, readProjectDrafts, writeProjectDraft } from "./projectDrafts";
import { blobToDataUrl, projectImageDataUrl, projectImageSrc } from "./projectImages";
import { formatCurrency } from "../data";
import { catalogueImageUrl } from "../catalogueImage";
import { BeforeAfterSlider } from "./BeforeAfterSlider";
import { MarbleWorldPanel } from "./MarbleWorldPanel";
import { ZoneGrid, type ZoneGridItem } from "./ZoneGrid";
import { roomDimensionFieldErrors, convertRoomUnit } from "./roomDimensions";

const directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW", "C"] as const;
const units = ["ft", "m", "cm"] as const;
const progressStates = ["planning", "designing", "grounding", "checking", "revising", "passed", "failed", "error"] as const;
const tabs = ["shopping", "vastu"] as const;
const wizardSteps = ["Space", "Style", "Preferences", "Vastu", "Budget", "Review"] as const;
const API_BASE = (process.env.NEXT_PUBLIC_MYSPACE_PUBLIC_BACKEND_URL ?? "").replace(/\/$/, "");
const MIN_BUDGET = 50000;
const MAX_BUDGET = 500000;
const BUDGET_STEP = 5000;

type Direction = (typeof directions)[number];
type Unit = (typeof units)[number];
type Tab = (typeof tabs)[number];
type ProgressState = (typeof progressStates)[number];

type CatalogueItem = {
  item_id: string;
  title: string;
  product_type: string;
  width_cm: number;
  depth_cm: number;
  height_cm?: number | null;
  material?: string | null;
  color?: string | null;
  price_inr: number;
  quantity?: number;
  image_path?: string | null;
  image_available?: boolean;
  placement_zone?: Direction | null;
};

type GroundedSlot = {
  slot: { slot_id: string; category: string; quantity?: number; purpose?: string; style_text?: string; placement_hint?: Direction | null };
  constraints?: { max_width_cm: number; max_depth_cm: number };
  placement_zone: Direction;
  selected_item?: CatalogueItem | null;
  alternatives: CatalogueItem[];
};

type VastuRuleResult = {
  rule_id: string;
  item_id: string;
  status: string;
  badge: string;
  note: string;
  rationale: string;
};

type VastuItemResult = {
  item_id: string;
  title: string;
  zone: Direction;
  badge: string;
  notes: string[];
  rule_results: VastuRuleResult[];
};

type BackendDesign = {
  design_id: string;
  session_id: string;
  project_id: string;
  project_name: string;
  user_id?: string | null;
  generated_at: string;
  room_brief: {
    room_type: string;
    width: number;
    depth: number;
    height?: number | null;
    units: Unit;
    budget_inr: number;
    style_words: string[];
    constraints: string[];
    vastu_enabled: boolean;
    main_door_direction?: Direction | null;
    compass_direction?: Direction | null;
  };
  concept_image?: ConceptImage | null;
  concept_history?: ConceptRevision[];
  source_images?: string[];
  last_revision_request?: string;
  last_product_update?: boolean;
  chat_messages?: Array<{ role: "user" | "assistant"; content: string }>;
  status: "passed" | "failed";
  grounder_output: { grounded_slots: GroundedSlot[] };
  critic_verdict: {
    passed: boolean;
    total_price_inr: number;
    fit: { status: string; notes: string[] };
    budget: { status: string; notes: string[] };
    sourceability: { status: string; notes: string[] };
    vastu: { status: string; notes: string[] };
    vastu_result?: { score: number; item_results: VastuItemResult[]; notes: string[] } | null;
  };
};

type DesignSummary = {
  design_id: string;
  session_id: string;
  project_id: string;
  project_name: string;
  user_id?: string | null;
  generated_at: string;
  status: string;
  room_type: string;
  total_price_inr: number;
  item_count: number;
  style_words: string[];
  preview_image_data_url?: string | null;
  preview_image_path?: string | null;
};

type StoredHomeowner = {
  id: string;
  name: string;
  email: string;
  location?: string;
  home_type?: string;
  preferred_units?: Unit;
};

type ProfileDraft = {
  name: string;
  location: string;
  homeType: string;
  preferredUnits: Unit;
};

type PhotoNote = {
  name: string;
  dataUrl: string;
  note: string;
};

type ProjectDraft = {
  ownerId: string;
  id: string;
  name: string;
  updatedAt: string;
  designId?: string;
  intake: {
    step: number;
    photos: PhotoNote[];
    roomType: string;
    unit: Unit;
    width: number;
    depth: number;
    height: number;
    widthInput?: string;
    depthInput?: string;
    heightInput?: string;
    budget: number;
    budgetInput: string;
    selectedStyles: string[];
    selectedPreferences: string[];
    vastuEnabled: boolean;
    mainDoor: Direction;
    compass: Direction;
    activeTab?: Tab;
    selectedRevisionId?: string;
    chatInput?: string;
  };
};

type StoredProject = {
  project_id: string;
  project_name: string;
  updated_at: string;
  draft_progress: Partial<ProjectDraft["intake"]>;
};

type StyleCard = {
  label: string;
  imageSrc: string;
  cues: string;
  palette: Array<{ name: string; hex: string }>;
};

type FinishScheduleItem = {
  category: string;
  recommendation: string;
  quantity: string;
  note: string;
  colourName: string;
  hex: string;
  link: string;
  linkLabel: string;
  colourSource?: "generated_image";
  imageCrop?: { x: number; y: number; width: number; height: number };
};

type ProjectChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
};

type ConceptImage = {
  mode: "generated" | "prompt_only";
  image_prompt: string;
  image_data_url?: string | null;
  notes: string[];
  revision_id?: string | null;
  concept_history?: ConceptRevision[];
};

type RevisionProduct = Partial<CatalogueItem> & {
  category: string;
  item_id: string;
  title: string;
  imageMatch?: "closest_catalogue_match" | "not_visible";
  matchConfidence?: number | null;
};

type ConceptRevision = ConceptImage & {
  revision_id: string;
  version: number;
  label: string;
  revision_text: string;
  generated_at: string;
  source: string;
  selected_products: RevisionProduct[];
  finish_schedule?: FinishScheduleItem[];
};

class ApiRequestError extends Error {
  design?: BackendDesign;

  constructor(message: string, design?: BackendDesign) {
    super(message);
    this.design = design;
  }
}

function apiUrl(path: string) {
  return `${API_BASE}${path}`;
}

function apiFetch(path: string, init?: RequestInit) {
  return fetch(apiUrl(path), { ...init, credentials: "include" });
}

function styleWords(value: string) {
  return value
    .toLowerCase()
    .split(/[, ]+/)
    .map((word) => word.trim())
    .filter(Boolean);
}

function constraintsFrom(value: string) {
  const normalized = value.toLowerCase();
  const constraints = [];
  if (normalized.includes("kid") || normalized.includes("child")) constraints.push("kid-friendly");
  if (normalized.includes("light")) constraints.push("natural light");
  if (normalized.includes("storage")) constraints.push("extra storage");
  if (normalized.includes("open")) constraints.push("open layout");
  return constraints.length ? constraints : ["clear circulation"];
}

function cmValue(value: number, unit: Unit) {
  if (unit === "cm") return value;
  if (unit === "m") return value * 100;
  return value * 30.48;
}

function safeImagePath(item: CatalogueItem) {
  return catalogueImageUrl(item.image_available ? item.image_path : null);
}

function productSearchUrl(item: CatalogueItem) {
  return `https://www.amazon.in/s?k=${encodeURIComponent(`${item.title} ${item.material ?? ""} ${item.color ?? ""}`.trim())}`;
}

function safePreviewPath(summary: DesignSummary) {
  if (summary.preview_image_data_url) return projectImageSrc(summary.preview_image_data_url, API_BASE);
  if (summary.preview_image_path) {
    return catalogueImageUrl(summary.preview_image_path);
  }
  return "/product-placeholder.svg";
}

function selectedSlots(design: BackendDesign | null) {
  return design?.grounder_output.grounded_slots.filter((slot) => slot.selected_item) ?? [];
}

function storedMessages(design: BackendDesign): ProjectChatMessage[] {
  return (design.chat_messages ?? []).map((message, index) => ({
    id: `${design.design_id}-message-${index}`,
    role: message.role,
    text: message.content,
    createdAt: design.generated_at,
  }));
}

function selectedStyleCues(styles: string[]) {
  return selectedStylePalettes(styles).map((card) => card.cues).join("; ");
}

function selectedStylePalettes(styles: string[]) {
  return styles
    .map((style) => styleCards.find((styleCard) => styleCard.label.toLowerCase() === style.trim().toLowerCase()))
    .filter((styleCard): styleCard is StyleCard => Boolean(styleCard));
}

function finishScheduleFor(
  styles: string[],
  roomType: string,
  slots: GroundedSlot[],
  revisionText = "",
  revisionMode: "targeted" | "variation" = "targeted",
): FinishScheduleItem[] {
  const normalizedStyles = styles.map((style) => style.toLowerCase());
  const has = (style: string) => normalizedStyles.includes(style);
  let leadPalette = selectedStylePalettes(styles)[0]?.palette ?? [
    { name: "Porcelain", hex: "#E9E5DC" }, { name: "Walnut", hex: "#76523B" }, { name: "Olive", hex: "#6F765A" },
    { name: "Charcoal", hex: "#333734" }, { name: "Burnt Rust", hex: "#B85C3E" },
  ];
  const normalizedRevision = revisionText.toLowerCase();
  const revisionPalettes = {
    calm: [
      { name: "Mineral White", hex: "#ECEDE8" }, { name: "Pale Oak", hex: "#CDBD9F" }, { name: "Eucalyptus", hex: "#82958B" },
      { name: "Soft Charcoal", hex: "#4A504D" }, { name: "Dusty Blue", hex: "#708A99" },
    ],
    warm: [
      { name: "Warm Ivory", hex: "#F3EBDD" }, { name: "Natural Walnut", hex: "#7A5740" }, { name: "Sage", hex: "#7B8668" },
      { name: "Deep Bronze", hex: "#433A32" }, { name: "Terracotta", hex: "#B85F42" },
    ],
    bright: [
      { name: "Gallery White", hex: "#F7F5EF" }, { name: "White Oak", hex: "#D9C49F" }, { name: "Sky Grey", hex: "#B9C6CA" },
      { name: "Ink", hex: "#2F3A3D" }, { name: "Soft Ochre", hex: "#C69A45" },
    ],
    alternate: [
      { name: "Soft Stone", hex: "#E2DED5" }, { name: "Smoked Oak", hex: "#80664F" }, { name: "Moss", hex: "#69745E" },
      { name: "Deep Teal", hex: "#315D5A" }, { name: "Clay", hex: "#B9684C" },
    ],
  };
  if (normalizedRevision) {
    if (/calm|quiet|soft|serene/.test(normalizedRevision)) leadPalette = revisionPalettes.calm;
    else if (/warm|cozy|cosy|earthy/.test(normalizedRevision)) leadPalette = revisionPalettes.warm;
    else if (/bright|light|airy|fresh/.test(normalizedRevision)) leadPalette = revisionPalettes.bright;
    else if (revisionMode === "variation" || /alternative|different|restyle/.test(normalizedRevision)) leadPalette = revisionPalettes.alternate;
  }
  const namedColours = [
    { pattern: /sage/, name: "Sage", hex: "#87947A" }, { pattern: /olive/, name: "Olive", hex: "#6F765A" },
    { pattern: /terracotta|rust/, name: "Terracotta", hex: "#B85F42" }, { pattern: /navy/, name: "Navy", hex: "#263B52" },
    { pattern: /teal/, name: "Deep Teal", hex: "#376B68" }, { pattern: /blue/, name: "Dusty Blue", hex: "#708A99" },
    { pattern: /green/, name: "Moss Green", hex: "#69745E" }, { pattern: /charcoal|black/, name: "Charcoal", hex: "#333734" },
    { pattern: /white|ivory/, name: "Warm White", hex: "#F3EFE5" }, { pattern: /beige|cream/, name: "Linen Beige", hex: "#D8C9B5" },
  ];
  const requestedColour = namedColours.find((colour) => colour.pattern.test(normalizedRevision));
  if (requestedColour) {
    const requestedIndex = /wall|paint/.test(normalizedRevision) ? 0 : 4;
    leadPalette = leadPalette.map((colour, index) => index === requestedIndex ? requestedColour : colour);
  }
  const [base, material, secondary, contrast, accent] = leadPalette;
  const palette = {
    wall: [base.name, base.hex],
    floor: [material.name, material.hex],
    secondary: [secondary.name, secondary.hex],
    contrast: [contrast.name, contrast.hex],
    accent: [accent.name, accent.hex],
  };
  const roomLabel = roomType.replaceAll("_", " ");
  const selectedCategories = new Set(slots.map((slot) => slot.slot.category));
  const sourceableNote = selectedCategories.size
    ? `Coordinates with selected ${Array.from(selectedCategories).join(", ")}.`
    : "Coordinates with selected sourceable furniture once generated.";

  const schedule: FinishScheduleItem[] = [
    {
      category: "Wall paint",
      recommendation: `${palette.wall[0]} washable low-sheen emulsion`,
      quantity: "1 main wall colour + 1 optional accent",
      note: "Use low-sheen washable paint for homeowner maintenance.",
      colourName: palette.wall[0],
      hex: palette.wall[1],
      link: "https://www.asianpaints.com/colour-catalogue.html",
      linkLabel: "Open Asian Paints catalogue",
    },
    {
      category: "Flooring",
      recommendation: `${palette.floor[0]} matte wood or stone-look finish`,
      quantity: "Room floor area + 10% cutting allowance",
      note: `Choose a durable finish suited to a ${roomLabel}; confirm the sample in daylight before ordering.`,
      colourName: palette.floor[0],
      hex: palette.floor[1],
      link: "https://www.mikasafloors.com/collections/pristine",
      linkLabel: "Browse Mikasa flooring",
    },
    {
      category: "Tiles",
      recommendation: `${palette.wall[0]} or ${palette.floor[0]} matte large-format tile`,
      quantity: "Feature or wet-zone area + 12% allowance",
      note: "Use one restrained tile family so it matches the generated room instead of adding a new pattern.",
      colourName: palette.wall[0],
      hex: palette.wall[1],
      link: "https://www.kajariaceramics.com/catalogues",
      linkLabel: "Browse Kajaria tiles",
    },
    {
      category: "Window treatments",
      recommendation: has("industrial") ? "linen curtains on black rods" : "linen or cotton curtains in warm off-white",
      quantity: "1 set per window",
      note: "Keep curtain length floor-touching where practical.",
      colourName: palette.secondary[0],
      hex: palette.secondary[1],
      link: "https://www.ikea.com/in/en/cat/curtains-10700/",
      linkLabel: "Browse IKEA curtains",
    },
    {
      category: "Plants",
      recommendation: has("minimal") || has("japandi") ? "one sculptural floor plant plus one small tabletop plant" : "two floor plants plus one tabletop plant",
      quantity: "2-3 plants",
      note: "Place larger greenery near natural light and keep circulation clear.",
      colourName: palette.secondary[0],
      hex: palette.secondary[1],
      link: "https://www.ugaoo.com/collections/indoor-plants",
      linkLabel: "Browse Ugaoo plants",
    },
    {
      category: "Paintings & wall art",
      recommendation: has("classic") ? "framed landscape or botanical artwork" : has("boho") ? "woven art or earthy abstract print" : "large abstract print matched to the palette",
      quantity: "1 large piece or 2 balanced frames",
      note: `Scale art to the ${roomLabel} wall instead of using small scattered frames.`,
      colourName: palette.contrast[0],
      hex: palette.contrast[1],
      link: "https://www.ikea.com/in/en/cat/wall-art-wall-painting-10788/",
      linkLabel: "Browse paintings and wall art",
    },
    {
      category: "Showpieces",
      recommendation: has("japandi") || has("minimal") ? "ceramic vessel, stone bowl, one tray" : "ceramic vessels, books, tray, candle holder, small sculptural object",
      quantity: "3-5 objects",
      note: "Group objects in odd numbers and leave empty surface area.",
      colourName: palette.accent[0],
      hex: palette.accent[1],
      link: "https://www.ikea.com/in/en/cat/decoration-de001/",
      linkLabel: "Browse IKEA decor",
    },
    {
      category: "Soft furnishings",
      recommendation: has("boho") ? "patterned cushions, textured throw, layered rug tones" : "2-4 cushions and one throw in the selected palette",
      quantity: "3-5 pieces",
      note: sourceableNote,
      colourName: palette.accent[0],
      hex: palette.accent[1],
      link: "https://www.ikea.com/in/en/cat/textiles-tl001/",
      linkLabel: "Browse IKEA textiles",
    },
    {
      category: "Lighting layer",
      recommendation: "warm 2700K bulbs, one ambient source, one task or accent source",
      quantity: "2 lighting layers minimum",
      note: "Avoid cool white bulbs; they make generated and real rooms feel less residential.",
      colourName: "Warm White",
      hex: "#FFD8A8",
      link: "https://www.ikea.com/in/en/cat/lighting-li001/",
      linkLabel: "Browse IKEA lighting",
    },
  ];
  if (roomType === "bedroom") {
    schedule.splice(schedule.length - 1, 0, {
      category: "Bedding",
      recommendation: `${palette.secondary[0]} cotton bed linen with coordinated duvet cover, sheet, and pillowcases`,
      quantity: "1 fitted or flat sheet + 1 duvet cover + 2-4 pillowcases",
      note: "Match the mattress size and repeat the generated room's textile colour instead of introducing a new palette.",
      colourName: palette.secondary[0],
      hex: palette.secondary[1],
      link: "https://www.ikea.com/in/en/cat/bed-linen-10651/",
      linkLabel: "Browse IKEA bed linen",
    });
  }
  if (roomType === "bathroom") {
    return schedule.filter((item) => !["Window treatments", "Paintings & wall art", "Soft furnishings", "Showpieces"].includes(item.category)).map((item) => {
      if (item.category === "Flooring") return { ...item, recommendation: `${palette.floor[0]} slip-resistant bathroom floor tile`, note: "Coordinate floor falls and drainage with the existing wet zone.", link: "https://www.kajariaceramics.com/catalogues", linkLabel: "Browse Kajaria tiles" };
      if (item.category === "Wall paint") return { ...item, recommendation: `${palette.wall[0]} moisture-resistant bathroom paint outside splash zones`, note: "Use a suitable tile or waterproof finish in shower splash zones." };
      if (item.category === "Plants") return { ...item, recommendation: "One compact humidity-tolerant plant", quantity: "1 plant", note: "Keep the basin, ventilation and walking area clear." };
      return item;
    });
  }
  if (roomType === "dining_room") {
    return schedule.map((item) => item.category === "Soft furnishings" ? { ...item, recommendation: `${palette.secondary[0]} washable table runner and coordinated placemats`, quantity: "1 table runner and 4 placemats", note: "Keep table linens clear of pendant lights and serving areas." } : item);
  }
  return schedule;
}

function DesignElementPreview({
  imageSrc,
  crop,
  alt,
}: {
  imageSrc: string;
  crop?: FinishScheduleItem["imageCrop"];
  alt: string;
}) {
  const validCrop = crop && crop.width > 0 && crop.height > 0;
  if (!validCrop) {
    return <div className="finish-design-preview full"><img src={imageSrc} alt={alt} /></div>;
  }
  return (
    <div
      className="finish-design-preview cropped"
      style={{ aspectRatio: `${crop.width * 1.5} / ${crop.height}` }}
    >
      <img
        src={imageSrc}
        alt={alt}
        style={{
          width: `${100000 / crop.width}%`,
          left: `${-100 * crop.x / crop.width}%`,
          top: `${-100 * crop.y / crop.height}%`,
        }}
      />
    </div>
  );
}

function errorMessage(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== "object" || !("detail" in payload)) return fallback;
  const { detail } = payload;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (detail && typeof detail === "object" && "message" in detail && typeof detail.message === "string" && detail.message.trim()) {
    return detail.message;
  }
  return fallback;
}

function errorDesign(payload: unknown) {
  if (!payload || typeof payload !== "object" || !("detail" in payload)) return undefined;
  return (payload as { detail?: { design?: BackendDesign } }).detail?.design;
}

const styleCards: StyleCard[] = [
  {
    label: "Modern",
    imageSrc: "/style-images/modern.png",
    cues: "clean lines, warm neutrals, walnut, black metal, restrained art",
    palette: [
      { name: "Porcelain", hex: "#E9E5DC" }, { name: "Walnut", hex: "#76523B" }, { name: "Olive", hex: "#6F765A" },
      { name: "Charcoal", hex: "#333734" }, { name: "Burnt Rust", hex: "#B85C3E" },
    ],
  },
  {
    label: "Minimal",
    imageSrc: "/style-images/minimal.png",
    cues: "negative space, pale oak, linen, hidden storage, very few objects",
    palette: [
      { name: "Chalk", hex: "#F4F1E8" }, { name: "Pale Oak", hex: "#D4C09D" }, { name: "Mushroom", hex: "#B4A99A" },
      { name: "Graphite", hex: "#3B403D" }, { name: "Soft Sage", hex: "#89917D" },
    ],
  },
  {
    label: "Scandinavian",
    imageSrc: "/style-images/scandinavian.png",
    cues: "light wood, wool, soft grey, airy storage, cozy practical layers",
    palette: [
      { name: "Nordic White", hex: "#F4F3EE" }, { name: "Blonde Oak", hex: "#D6BE96" }, { name: "Mist", hex: "#B7C1BD" },
      { name: "Fjord Blue", hex: "#728A96" }, { name: "Soft Ochre", hex: "#C49A4A" },
    ],
  },
  {
    label: "Boho",
    imageSrc: "/style-images/boho.png",
    cues: "rattan, jute, terracotta, patterned textiles, plants, collected decor",
    palette: [
      { name: "Warm Ivory", hex: "#F1E7D4" }, { name: "Terracotta", hex: "#B85F42" }, { name: "Saffron", hex: "#D39A35" },
      { name: "Deep Teal", hex: "#376B68" }, { name: "Leaf Green", hex: "#52634A" },
    ],
  },
  {
    label: "Contemporary",
    imageSrc: "/style-images/contemporary.png",
    cues: "curved forms, statement lighting, abstract art, mixed stone and wood",
    palette: [
      { name: "Soft Taupe", hex: "#C8BAAA" }, { name: "American Walnut", hex: "#77533B" }, { name: "Ink", hex: "#30363A" },
      { name: "Burnt Rust", hex: "#A8563D" }, { name: "Mineral Blue", hex: "#647D86" },
    ],
  },
  {
    label: "Classic",
    imageSrc: "/style-images/classic.png",
    cues: "symmetry, carved wood, brass, framed art, tailored upholstery",
    palette: [
      { name: "Soft Cream", hex: "#F2E8D5" }, { name: "Warm Walnut", hex: "#76513A" }, { name: "Heritage Navy", hex: "#34465B" },
      { name: "Oxblood", hex: "#743E3D" }, { name: "Antique Brass", hex: "#B08D57" },
    ],
  },
  {
    label: "Japandi",
    imageSrc: "/style-images/japandi.png",
    cues: "low furniture, slatted wood, linen, clay, stone, muted earth tones",
    palette: [
      { name: "Limewash", hex: "#D9CFBD" }, { name: "Natural Oak", hex: "#C4A477" }, { name: "Clay", hex: "#A8684E" },
      { name: "Muted Olive", hex: "#727760" }, { name: "Sumi Ink", hex: "#343635" },
    ],
  },
  {
    label: "Industrial",
    imageSrc: "/style-images/industrial.png",
    cues: "cognac leather, black steel, brick, concrete, reclaimed wood",
    palette: [
      { name: "Concrete", hex: "#A7A39D" }, { name: "Black Steel", hex: "#282B2C" }, { name: "Cognac", hex: "#9A5F3D" },
      { name: "Brick", hex: "#8E4937" }, { name: "Aged Brass", hex: "#A4844C" },
    ],
  },
];
const preferenceOptions = ["More storage", "Natural light", "Open layout", "Greenery", "Warm tones", "Modern look", "Smart lighting", "Kid friendly"];

function restoredStyles(...sources: (string[] | undefined)[]) {
  for (const source of sources) {
    const labels = selectedStylePalettes(source ?? []).map((card) => card.label);
    if (labels.length) return [...new Set(labels)];
  }
  return ["Modern"];
}

function legacySelections(design: BackendDesign, savedStyles?: string[]) {
  const initial = design.chat_messages?.find((message) => message.role === "user")?.content;
  const questionnaire = initial?.match(/\. Style: (.*?)\. Preferences: (.*?)\. Photo notes:/);
  const selectedStyles = restoredStyles(savedStyles, questionnaire?.[1].split(","), design.room_brief.style_words);
  if (questionnaire) {
    return {
      selectedStyles,
      selectedPreferences: questionnaire[2].split(",").map((value) => value.trim())
        .filter((value) => preferenceOptions.includes(value)),
    };
  }
  const brief = design.room_brief;
  const constraints = brief.constraints.map((value) => value.toLowerCase());
  const keywords = brief.style_words.join(" ").toLowerCase();
  return {
    selectedStyles,
    selectedPreferences: preferenceOptions.filter((option) =>
      keywords.includes(option.toLowerCase())
      || constraints.includes(({ "More storage": "extra storage", "Kid friendly": "kid-friendly" } as Record<string, string>)[option]
        ?? option.toLowerCase()),
    ),
  };
}

function newProjectId() {
  return `project-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function newChatMessage(role: ProjectChatMessage["role"], text: string): ProjectChatMessage {
  return {
    id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    role,
    text,
    createdAt: new Date().toISOString(),
  };
}

export function WorkspaceClient({ routeId }: { routeId?: string }) {
  const presetBudgetNumber = 245000;
  const router = useRouter();
  const [homeowner, setHomeowner] = useState<StoredHomeowner | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileDraft, setProfileDraft] = useState<ProfileDraft>({ name: "", location: "", homeType: "apartment", preferredUnits: "ft" });
  const [authLoading, setAuthLoading] = useState(true);
  const [drafts, setDrafts] = useState<ProjectDraft[]>([]);
  const [storedProjects, setStoredProjects] = useState<StoredProject[]>([]);
  const [projectStorageEnabled, setProjectStorageEnabled] = useState<boolean | null>(null);
  const [imageStorageEnabled, setImageStorageEnabled] = useState(false);
  const draftWrites = useRef<Promise<void>>(Promise.resolve());
  const latestDraftWrite = useRef(0);
  const syncedPhotoUrls = useRef(new WeakMap<PhotoNote, string>());
  const [draftError, setDraftError] = useState("");
  const [routeError, setRouteError] = useState("");
  const [openingDraft, setOpeningDraft] = useState(false);
  const draftAction = useRef(false);
  const mounted = useRef(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const productMain = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [activeTab, setActiveTab] = useState<Tab>("shopping");
  const [progress, setProgress] = useState<ProgressState>("planning");
  const [sessionId, setSessionId] = useState("");
  const [currentProjectId, setCurrentProjectId] = useState(() => routeId ?? newProjectId());
  const [design, setDesign] = useState<BackendDesign | null>(null);
  const [conceptImage, setConceptImage] = useState<ConceptImage | null>(null);
  const [selectedRevisionId, setSelectedRevisionId] = useState("");
  const [savedDesigns, setSavedDesigns] = useState<DesignSummary[]>([]);
  const [projectChats, setProjectChats] = useState<Record<string, ProjectChatMessage[]>>({});
  const [photos, setPhotos] = useState<PhotoNote[]>([]);
  const [loading, setLoading] = useState(false);
  const [conceptLoading, setConceptLoading] = useState(false);
  const [selectingItemId, setSelectingItemId] = useState("");
  const [deletingProjectId, setDeletingProjectId] = useState("");
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [roomType, setRoomType] = useState("living_room");
  const [unit, setUnit] = useState<Unit>("ft");
  const [widthInput, setWidthInput] = useState("14");
  const [depthInput, setDepthInput] = useState("18");
  const [heightInput, setHeightInput] = useState("10");
  const [budget, setBudget] = useState(presetBudgetNumber);
  const [budgetInput, setBudgetInput] = useState(String(presetBudgetNumber));
  const [selectedStyles, setSelectedStyles] = useState(["Modern"]);
  const [selectedPreferences, setSelectedPreferences] = useState(["More storage", "Natural light", "Greenery"]);
  const [vastuEnabled, setVastuEnabled] = useState(false);
  const [mainDoor, setMainDoor] = useState<Direction>("N");
  const [compass, setCompass] = useState<Direction>("N");
  const [chatInput, setChatInput] = useState("Make this calmer and keep the same budget.");

  const style = [...selectedStyles, ...selectedPreferences].join(" ");
  const designGoal = `Design my ${roomType.replaceAll("_", " ")} with ${selectedStyles.join(", ")} style.`;
  const message = `Create a saved design with ${selectedPreferences.join(", ")}.`;
  const width = Number(widthInput) || 0;
  const depth = Number(depthInput) || 0;
  const height = Number(heightInput) || 0;
  const dimensionFieldErrors = roomDimensionFieldErrors(roomType, width, depth, unit, height);
  const dimensionError = Object.values(dimensionFieldErrors).join(" ");
  const dimensionsLabel = `${depth} ${unit} x ${width} ${unit} x ${height} ${unit}`;
  const projectName = `${roomType.replaceAll("_", " ")} - ${selectedStyles.slice(0, 2).join(", ") || "New design"}`;
  const photoNotes = photos.map((photo) => `${photo.name}: ${photo.note}`);
  const slots = selectedSlots(design);
  const budgetStatus = design?.critic_verdict.budget.status ?? "waiting";
  const vastuScore = design?.critic_verdict.vastu_result?.score ?? 0;
  const styleCueText = selectedStyleCues(selectedStyles);
  const leadStylePalette = selectedStylePalettes(selectedStyles)[0];
  const palettePrompt = leadStylePalette
    ? `${leadStylePalette.label}: ${leadStylePalette.palette.map((colour) => `${colour.name} ${colour.hex}`).join(", ")}`
    : "";
  const sourceImage = design?.source_images?.[0] ?? photos[0]?.dataUrl ?? null;
  const conceptHistory = design?.concept_history ?? conceptImage?.concept_history ?? [];
  const selectedRevision = conceptHistory.find((revision) => revision.revision_id === selectedRevisionId)
    ?? conceptHistory.slice().reverse().find((revision) =>
      revision.image_data_url || (revision.revision_id === conceptImage?.revision_id && conceptImage.image_data_url),
    )
    ?? conceptHistory.at(-1);
  const selectedRevisionIndex = selectedRevision
    ? conceptHistory.findIndex((revision) => revision.revision_id === selectedRevision.revision_id)
    : -1;
  const displayedConcept = selectedRevision && (selectedRevision.image_data_url || selectedRevision.revision_id !== conceptImage?.revision_id)
    ? selectedRevision
    : conceptImage ?? selectedRevision;
  const hasConceptImage = Boolean(displayedConcept?.image_data_url);
  const previousConceptImage = selectedRevisionIndex > 0 ? conceptHistory[selectedRevisionIndex - 1]?.image_data_url : null;
  const comparisonImage = previousConceptImage ?? sourceImage;
  const imageFilename = `${roomType}_${selectedStyles.join("_")}_${selectedPreferences.join("_")}.jpg`.replaceAll(" ", "_").toLowerCase();
  const displayedImageSrc = displayedConcept?.image_data_url
    ? projectImageSrc(displayedConcept.image_data_url, API_BASE) : null;
  const imageDownload = displayedConcept?.image_data_url?.startsWith("/api/projects/")
    ? `${displayedImageSrc}?download=${encodeURIComponent(imageFilename)}` : displayedImageSrc;
  const pendingProductUpdate = Boolean(design?.last_product_update && design?.last_revision_request);
  const showingLatestRevision = selectedRevision?.revision_id === conceptHistory.at(-1)?.revision_id;
  const revisionProducts = pendingProductUpdate && showingLatestRevision ? undefined : selectedRevision?.selected_products;
  const displayedProducts: RevisionProduct[] = revisionProducts ?? slots.map((slot) => ({
    ...(slot.selected_item as CatalogueItem),
    category: slot.slot.category,
    quantity: slot.slot.quantity ?? 1,
  }));
  const displayedSlots: GroundedSlot[] = revisionProducts
    ? revisionProducts.map((product) => {
      const currentSlot = slots.find((slot) => slot.slot.category === product.category || slot.selected_item?.item_id === product.item_id);
      const isCurrentSelection = currentSlot?.selected_item?.item_id === product.item_id;
      return {
        slot: { ...(currentSlot?.slot ?? { slot_id: `revision-${product.item_id}`, category: product.category }), quantity: product.quantity ?? currentSlot?.slot.quantity ?? 1 },
        constraints: currentSlot?.constraints,
        placement_zone: (product.placement_zone ?? currentSlot?.placement_zone ?? "C") as Direction,
        selected_item: product as CatalogueItem,
        alternatives: isCurrentSelection ? currentSlot?.alternatives ?? [] : [],
      };
    })
    : slots;

  const visibleTotal = displayedSlots.reduce((sum, slot) => sum + (slot.selected_item?.price_inr ?? 0) * (slot.slot.quantity ?? 1), 0);
  const backendTotal = revisionProducts ? visibleTotal : design?.critic_verdict.total_price_inr ?? 0;
  const exactTotal = design ? visibleTotal === backendTotal : false;
  const budgetPercent = budget > 0 ? Math.min(100, Math.round(((design ? backendTotal : budget) / budget) * 100)) : 0;
  const finishSchedule = selectedRevision?.finish_schedule?.length
    ? selectedRevision.finish_schedule
    : finishScheduleFor(selectedStyles, roomType, displayedSlots, selectedRevision?.revision_text);
  const widthCm = Math.round(cmValue(width, unit));
  const depthCm = Math.round(cmValue(depth, unit));
  const zoneItems: ZoneGridItem[] = displayedSlots.map((slot) => ({
    slot: slot.slot.category.replaceAll("_", " "),
    detail: slot.selected_item?.title ?? slot.slot.category,
    zone: slot.placement_zone,
  }));
  const ruleResults = useMemo(() => {
    return design?.critic_verdict.vastu_result?.item_results.flatMap((item) => item.rule_results) ?? [];
  }, [design]);
  const projectCards = useMemo(() => {
    const latestByProject = new Map<string, DesignSummary>();
    for (const savedDesign of savedDesigns) {
      const existing = latestByProject.get(savedDesign.project_id);
      if (!existing || new Date(savedDesign.generated_at) > new Date(existing.generated_at)) {
        latestByProject.set(savedDesign.project_id, savedDesign);
      }
    }
    const cards = Array.from(latestByProject.values(), (saved) => ({
      projectId: saved.project_id,
      routeId: saved.project_id,
      name: saved.project_name,
      date: saved.generated_at,
      preview: safePreviewPath(saved),
      detail: `${saved.item_count} items · ${new Date(saved.generated_at).toLocaleDateString()}`,
      hasSavedDesign: true,
    }));
    for (const draft of drafts) {
      if (latestByProject.has(draft.id)) continue;
      cards.push({
        projectId: draft.id, routeId: draft.id, name: draft.name, date: draft.updatedAt,
        preview: draft.intake.photos[0] ? projectImageSrc(draft.intake.photos[0].dataUrl, API_BASE) : "/product-placeholder.svg",
        detail: draft.designId ? "Saved design" : `Draft · ${wizardSteps[draft.intake.step]}`,
        hasSavedDesign: Boolean(draft.designId) || storedProjects.some((project) => project.project_id === draft.id),
      });
    }
    for (const project of storedProjects) {
      if (cards.some((card) => card.projectId === project.project_id)) continue;
      cards.push({
        projectId: project.project_id, routeId: project.project_id, name: project.project_name,
        date: project.updated_at, preview: "/product-placeholder.svg", detail: "Draft", hasSavedDesign: true,
      });
    }
    return cards.sort((left, right) => Date.parse(right.date) - Date.parse(left.date));
  }, [savedDesigns, drafts, storedProjects]);
  const activeDraftId = design?.project_id ?? (drafts.some((draft) => draft.id === routeId)
    || storedProjects.some((project) => project.project_id === routeId) ? routeId : undefined);
  const intake = useMemo<ProjectDraft["intake"]>(() => ({
    step, photos, roomType, unit, width, depth, height, widthInput, depthInput, heightInput, budget, budgetInput,
    selectedStyles, selectedPreferences, vastuEnabled, mainDoor, compass, activeTab, selectedRevisionId, chatInput,
  }), [step, photos, roomType, unit, width, depth, height, widthInput, depthInput, heightInput, budget, budgetInput,
    selectedStyles, selectedPreferences, vastuEnabled, mainDoor, compass, activeTab, selectedRevisionId, chatInput]);
  const latestIntake = useRef(intake);
  useEffect(() => { latestIntake.current = intake; }, [intake]);
  const activeProjectMessages = projectChats[currentProjectId] ?? [];

  const roomBrief = {
    room_type: roomType,
    width,
    depth,
    height,
    units: unit,
    budget_inr: budget,
    style_words: styleWords(style),
    constraints: constraintsFrom(style),
    vastu_enabled: vastuEnabled,
    main_door_direction: mainDoor,
    compass_direction: compass,
  };

  useEffect(() => {
    let active = true;
    mounted.current = true;
    const next = routeId ? `/project/${encodeURIComponent(routeId)}` : "/workspace";
    apiFetch("/api/auth/me")
      .then(async (response) => {
        if (!active) return;
        if (!response.ok) {
          router.replace(`/login?next=${encodeURIComponent(next)}`);
          return;
        }
        const payload = await response.json();
        if (!active) return;
        setHomeowner(payload.user);
        const preferredUnit = payload.user.preferred_units;
        if (units.includes(preferredUnit)) {
          setUnit(preferredUnit);
          setWidthInput(String(convertRoomUnit(14, "ft", preferredUnit).toFixed(2)));
          setDepthInput(String(convertRoomUnit(18, "ft", preferredUnit).toFixed(2)));
          setHeightInput(String(convertRoomUnit(10, "ft", preferredUnit).toFixed(2)));
        }
        const [localDrafts, remoteDesigns, projectList] = await Promise.all([
          readProjectDrafts<ProjectDraft>(payload.user.id).catch(() => {
            if (active) setDraftError("Could not read projects saved in this browser.");
            return [];
          }),
          refreshSavedDesigns(payload.user).catch((caught) => {
            if (active) setError(caught instanceof Error ? caught.message : "Could not load saved projects.");
            return [] as DesignSummary[];
          }),
          apiFetch("/api/projects?image_urls=true").then(parseResponse).catch(() => {
            if (active) setDraftError("Could not load projects from the database.");
            return { storage_enabled: null, projects: [] };
          }) as Promise<{ storage_enabled: boolean | null; image_storage_enabled?: boolean; projects: StoredProject[] }>,
        ]);
        if (!active) return;
        setProjectStorageEnabled(projectList.storage_enabled);
        setImageStorageEnabled(projectList.image_storage_enabled === true);
        setStoredProjects(projectList.projects);
        const browserDrafts = new Map(localDrafts.map((draft) => [draft.id, draft]));
        for (const project of projectList.projects) {
          const saved = project.draft_progress;
          if (typeof saved.step !== "number") continue;
          const local = browserDrafts.get(project.project_id);
          if (local && Date.parse(local.updatedAt) > Date.parse(project.updated_at)) continue;
          const photos = saved.photos?.flatMap((photo, index) => {
            if (typeof photo.dataUrl === "string" && photo.dataUrl) return [photo];
            const backup = local?.intake.photos[index];
            return backup?.name === photo.name ? [{ ...photo, dataUrl: backup.dataUrl }] : [];
          }) ?? local?.intake.photos ?? [];
          browserDrafts.set(project.project_id, {
            ownerId: payload.user.id, id: project.project_id, name: project.project_name,
            updatedAt: project.updated_at, designId: local?.designId,
            intake: { ...saved, photos } as ProjectDraft["intake"],
          });
        }
        const mergedDrafts = [...browserDrafts.values()];
        setDrafts(mergedDrafts);
        if (!routeId) return;
        const draft = browserDrafts.get(routeId);
        const storedProject = projectList.projects.find((project) => project.project_id === routeId);
        const saved = remoteDesigns.filter((entry) => entry.project_id === routeId)
          .sort((left, right) => Date.parse(right.generated_at) - Date.parse(left.generated_at))[0];
        const savedId = saved?.design_id ?? draft?.designId;
        if (savedId || (!draft && !storedProject)) {
          const problem = await loadDesign(savedId ?? routeId, browserDrafts);
          if (active && problem) {
            if (draft) restoreIntake(draft.intake);
            setRouteError(problem);
          }
        } else if (draft) {
          restoreIntake(draft.intake);
        }
      })
      .catch(() => {
        if (active) setError("We could not connect to your account. Check that the backend is running.");
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => { active = false; mounted.current = false; };
  }, [routeId, router]);

  useEffect(() => {
    if (authLoading || routeError || !activeDraftId || !homeowner || deletingProjectId === activeDraftId) return;
    const draft = {
      ownerId: homeowner.id, id: activeDraftId, name: design?.project_name ?? projectName,
      updatedAt: new Date().toISOString(), designId: design?.design_id, intake,
    };
    const writeId = ++latestDraftWrite.current;
    const localSave = writeProjectDraft(draft);
    const remoteSave = draftWrites.current.then(() => latestDraftWrite.current === writeId && syncDraft(draft));
    const save = Promise.allSettled([localSave, remoteSave]);
    draftWrites.current = save.then(() => undefined);
    void save.then(([localResult, remoteResult]) => {
      if (!mounted.current || latestDraftWrite.current !== writeId) return;
      setDrafts((current) => [...current.filter((entry) => entry.id !== draft.id), draft]);
      const synced = remoteResult.status === "fulfilled" && remoteResult.value;
      if (localResult.status === "rejected" && (!synced || (!imageStorageEnabled && draft.intake.photos.length))) {
        setDraftError("Could not save all project changes. Check your connection and browser storage.");
      } else if (remoteResult.status === "rejected") {
        const message = remoteResult.reason instanceof ApiRequestError ? ` ${remoteResult.reason.message}` : "";
        setDraftError(`Your draft is saved in this browser. Online sync failed.${message}`);
      } else if (projectStorageEnabled === null) {
        setDraftError("Your draft is saved in this browser. Project storage could not be reached.");
      } else {
        setDraftError(!imageStorageEnabled && draft.intake.photos.length
          ? "Project photo storage is unavailable. New photos are saved in this browser." : "");
      }
    });
  }, [authLoading, routeError, activeDraftId, homeowner, design?.design_id, design?.project_name,
    projectName, intake, projectStorageEnabled, imageStorageEnabled, deletingProjectId]);

  useEffect(() => {
    if (!authLoading && !routeId && window.location.hash === "#new-project") highlightWorkspace();
  }, [authLoading, routeId]);

  function updateBudgetFromSlider(value: number) {
    setBudget(value);
    setBudgetInput(String(value));
  }

  function updateBudgetInput(value: string) {
    setBudgetInput(value);
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= MIN_BUDGET && parsed <= MAX_BUDGET) {
      setBudget(Math.round(parsed));
    }
  }

  function commitBudgetInput() {
    const parsed = Number(budgetInput);
    const normalized = Number.isFinite(parsed)
      ? Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, Math.round(parsed)))
      : budget;
    setBudget(normalized);
    setBudgetInput(String(normalized));
  }

  function updateProjectChat(projectId: string, updater: (messages: ProjectChatMessage[]) => ProjectChatMessage[]) {
    setProjectChats((current) => {
      const next = { ...current, [projectId]: updater(current[projectId] ?? []) };
      return next;
    });
  }

  function appendProjectMessage(projectId: string, role: ProjectChatMessage["role"], text: string) {
    updateProjectChat(projectId, (messages) => [...messages, newChatMessage(role, text)]);
  }

  async function parseResponse(response: Response) {
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new ApiRequestError(errorMessage(payload, `API request failed (HTTP ${response.status})`), errorDesign(payload));
    return payload;
  }

  async function refreshSavedDesigns(user = homeowner) {
    if (!user) {
      setSavedDesigns([]);
      return [] as DesignSummary[];
    }
    const response = await apiFetch("/api/designs?image_urls=true");
    const payload = await parseResponse(response);
    const designs: DesignSummary[] = payload.designs ?? [];
    setSavedDesigns(designs);
    return designs;
  }

  function toggleOption(value: string, selected: string[], setter: (values: string[]) => void, limit?: number) {
    if (selected.includes(value)) {
      setter(selected.filter((item) => item !== value));
      return;
    }
    if (limit && selected.length >= limit) return;
    setter([...selected, value]);
  }

  function fileToDataUrl(file: File) {
    const heifExtension = file.name.match(/\.(heic|heif)$/i)?.[1];
    const image = file.type.startsWith("image/") ? file
      : heifExtension ? file.slice(0, file.size, `image/${heifExtension.toLowerCase()}`) : null;
    if (!image) throw new Error("Choose an image file.");
    return blobToDataUrl(image);
  }

  async function handlePhotos(files: FileList | File[] | null) {
    const additions = Array.from(files ?? []).slice(0, 4 - photos.length);
    if (!additions.length || draftAction.current) return;
    draftAction.current = true;
    setOpeningDraft(true);
    setDraftError("");
    try {
      const selected = await Promise.all(additions.map(async (file) => ({
        name: file.name,
        dataUrl: await fileToDataUrl(file),
        note: "Uploaded room photo to preserve architecture, light, and existing layout.",
      }))).catch(() => {
        throw new Error("Could not read the selected photos. Try choosing the files again.");
      });
      if (!mounted.current) return;
      const current = latestIntake.current;
      const nextPhotos = [...current.photos, ...selected];
      if (routeId) setPhotos(nextPhotos);
      else await openNewDraft({ ...current, photos: nextPhotos });
    } catch (caught) {
      if (mounted.current) setDraftError(caught instanceof Error ? caught.message : "Could not save the selected photos.");
    } finally {
      draftAction.current = false;
      if (mounted.current) setOpeningDraft(false);
    }
  }

  async function openNewDraft(nextIntake: ProjectDraft["intake"]) {
    if (!homeowner) return;
    const draft: ProjectDraft = {
      ownerId: homeowner.id, id: currentProjectId, name: projectName,
      updatedAt: new Date().toISOString(), intake: nextIntake,
    };
    const [local, remote] = await Promise.allSettled([writeProjectDraft(draft), syncDraft(draft)]);
    if (local.status === "rejected" && (remote.status === "rejected" || !remote.value
      || (!imageStorageEnabled && nextIntake.photos.length))) {
      throw new Error("Could not save the project. Check your connection or browser storage and try again.");
    }
    if (mounted.current) router.push(`/project/${encodeURIComponent(draft.id)}`);
  }

  async function syncDraft(draft: ProjectDraft) {
    if (projectStorageEnabled !== true) return false;
    const response = await apiFetch(`/api/projects/${encodeURIComponent(draft.id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        project_name: draft.name,
        draft_progress: {
          ...draft.intake,
          photos: draft.intake.photos.map((photo) => ({
            name: photo.name,
            note: photo.note,
            ...(imageStorageEnabled ? { dataUrl: syncedPhotoUrls.current.get(photo) ?? photo.dataUrl } : {}),
          })),
        },
      }),
    });
    const result = await parseResponse(response);
    const storedPhotos = result.draft_progress?.photos as PhotoNote[] | undefined;
    draft.intake.photos.forEach((photo, index) => {
      const url = storedPhotos?.[index]?.dataUrl;
      if (url?.startsWith("/api/projects/")) syncedPhotoUrls.current.set(photo, url);
    });
    return result.storage_enabled === true;
  }

  function restoreIntake(saved: Partial<ProjectDraft["intake"]>) {
    if (saved.step !== undefined) setStep(saved.step);
    if (saved.photos) setPhotos(saved.photos);
    if (saved.roomType) setRoomType(saved.roomType);
    if (saved.unit) setUnit(saved.unit);
    if (saved.widthInput !== undefined || saved.width !== undefined) setWidthInput(saved.widthInput ?? String(saved.width || ""));
    if (saved.depthInput !== undefined || saved.depth !== undefined) setDepthInput(saved.depthInput ?? String(saved.depth || ""));
    if (saved.heightInput !== undefined || saved.height !== undefined) setHeightInput(saved.heightInput ?? String(saved.height || ""));
    if (saved.budget !== undefined) setBudget(saved.budget);
    if (saved.budgetInput !== undefined || saved.budget !== undefined) setBudgetInput(saved.budgetInput ?? String(saved.budget));
    setSelectedStyles(restoredStyles(saved.selectedStyles));
    if (saved.selectedPreferences) setSelectedPreferences(saved.selectedPreferences);
    if (saved.vastuEnabled !== undefined) setVastuEnabled(saved.vastuEnabled);
    if (saved.mainDoor) setMainDoor(saved.mainDoor);
    if (saved.compass) setCompass(saved.compass);
    if (saved.activeTab) setActiveTab(saved.activeTab);
    if (saved.selectedRevisionId !== undefined) setSelectedRevisionId(saved.selectedRevisionId);
    if (saved.chatInput !== undefined) setChatInput(saved.chatInput);
  }

  async function loadDesign(designId: string, draftsByProject: Map<string, ProjectDraft>) {
    setLoading(true);
    setError("");
    setWarning("");
    try {
      const response = await apiFetch(`/api/design/${encodeURIComponent(designId)}?image_urls=true`);
      const payload = await parseResponse(response);
      const loaded: BackendDesign = payload.design;
      const brief = loaded.room_brief;
      const saved = draftsByProject.get(loaded.project_id)?.intake;
      const selections = legacySelections(loaded, saved?.selectedStyles);
      restoreIntake({
        step: 5, photos: [], roomType: brief.room_type, unit: brief.units,
        width: brief.width, depth: brief.depth,
        height: brief.height ?? Number(convertRoomUnit(10, "ft", brief.units).toFixed(2)),
        budget: brief.budget_inr, vastuEnabled: brief.vastu_enabled,
        mainDoor: brief.main_door_direction ?? "N", compass: brief.compass_direction ?? "N",
        activeTab: brief.vastu_enabled ? "vastu" : "shopping", selectedRevisionId: "",
        ...saved,
        selectedStyles: selections.selectedStyles,
        selectedPreferences: saved?.selectedPreferences?.every((preference) => preferenceOptions.includes(preference))
          ? saved.selectedPreferences : selections.selectedPreferences,
      });
      setDesign(loaded);
      setSessionId(loaded.session_id);
      setCurrentProjectId(loaded.project_id);
      setConceptImage(loaded.concept_image ?? null);
      const messages = storedMessages(loaded);
      updateProjectChat(loaded.project_id, () => messages.length ? messages : [
        newChatMessage("assistant", `Loaded ${loaded.project_name}. Ask for a revision to continue this project chat.`),
      ]);
      setProgress(loaded.status === "failed" ? "failed" : "passed");
    } catch (caught) {
      setProgress("error");
      return caught instanceof Error ? caught.message : "Could not open this design.";
    } finally {
      setLoading(false);
    }
  }

  function capitalizeFirstLetter(val: string) {
    return String(val).charAt(0).toUpperCase() + String(val).slice(1);
  }

  async function createNewSessionAndSendMessage() {
    if (dimensionError) { setError(dimensionError); return; }
    setLoading(true);
    setError("");
    setWarning("");
    setDesign(null);
    setConceptImage(null);
    setSelectedRevisionId("");
    setProgress("planning");
    const projectId = currentProjectId;
    const firstMessage = [
      designGoal,
      `Dimensions: ${dimensionsLabel}.`,
      `Style: ${selectedStyles.join(", ")}.`,
      `Preferences: ${selectedPreferences.join(", ")}.`,
      `Photo notes: ${photoNotes.join("; ") || "no photos uploaded"}.`,
      message,
    ].join(" ");
    updateProjectChat(projectId, () => [
      newChatMessage("user", firstMessage),
      newChatMessage("assistant", "Checking dimensions, budget, style, catalogue items, and room constraints for this project..."),
    ]);
    try {
      const sessionResponse = await apiFetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brief: roomBrief, user_id: homeowner?.id, project_id: projectId, project_name: projectName }),
      });
      const sessionPayload = await parseResponse(sessionResponse);
      setSessionId(sessionPayload.session_id);
      setProgress("designing");


      const chatResponse = await apiFetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionPayload.session_id,
          message: firstMessage,
          max_retries: 2,
        }),
      });

      setProgress("grounding");
      const chatPayload = await parseResponse(chatResponse);


      const warningArray = [];

      if (!chatPayload?.design?.critic_verdict?.passed) {
        const constraints: string[] = ["budget", "fit", "sourceability", "vastu"];
        for (let constraint of constraints) {
          if (chatPayload?.design?.critic_verdict[constraint]["status"] == "fail") {
            warningArray.push(`${capitalizeFirstLetter(constraint)} constraint could not be satisfied`);
          }
        }

        const warningString = warningArray.join("\n");

        setWarning(warningString);
      }


      setProgress("checking");
      setDesign(chatPayload.design);


      await refreshSavedDesigns().catch(() => undefined);
      setProgress(chatPayload.design?.status === "failed" ? "failed" : "passed");
      appendProjectMessage(projectId, "assistant", "The sourceable plan is ready. I am generating the final room image now.");
      const imagePayload = await generateConcept(chatPayload.design);
      appendProjectMessage(projectId, "assistant", imagePayload?.mode === "generated" ? "The generated room image is ready." : "The image prompt is ready, but the backend image key is not configured.");
      setActiveTab(vastuEnabled ? "vastu" : "shopping");
      await refreshSavedDesigns();
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.design) {
        setDesign(caught.design);
        await refreshSavedDesigns().catch(() => undefined);
      }
      setProgress("error");
      setError(caught instanceof Error ? caught.message : "general error");
    } finally {
      setLoading(false);
    }
  }

  async function generateConcept(
    sourceDesign = design,
    revisionText = "",
    baseRevisionId = selectedRevisionId,
    revisionMode: "targeted" | "variation" = "targeted",
  ) {
    if (!sourceDesign) return;
    setConceptLoading(true);
    try {
      const revisionSchedule = finishScheduleFor(
        selectedStyles,
        roomType,
        selectedSlots(sourceDesign),
        revisionText,
        revisionMode,
      );
      const scheduledPalette = revisionSchedule
        .filter((item, index, items) => items.findIndex((candidate) => candidate.hex === item.hex) === index)
        .slice(0, 5)
        .map((item) => `${item.colourName} ${item.hex}`)
        .join(", ");
      const response = await apiFetch("/api/concept-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          design_id: sourceDesign.design_id,
          base_revision_id: revisionText && baseRevisionId ? baseRevisionId : undefined,
          revision_mode: revisionMode,
          project_type: photos.length || sourceDesign.source_images?.length ? "renovation" : "new_space",
          room_type: roomType,
          dimensions: dimensionsLabel,
          style_words: styleWords(style),
          constraints: constraintsFrom(style),
          questionnaire: {
            mood: selectedStyles.join(", "),
            style_cues: styleCueText,
            colour_palette: revisionText ? scheduledPalette : palettePrompt,
            colour_distribution: "Use a 55% dominant base, 20% natural material tone, 15% secondary hue, and two 5% accents. Show at least four palette colours in the room.",
            material_schedule: revisionSchedule.map((item) => `${item.category}: ${item.recommendation}; ${item.colourName} ${item.hex}`).join(" | "),
            homeowner_location: homeowner?.location || "not provided",
            home_type: homeowner?.home_type || "not provided",
            priority: selectedPreferences.join(", "),
            avoid: "clutter, wrong scale, unrealistic furniture",
            lifestyle: "homeowner-led design",
          },
          photo_notes: photoNotes,
          photo_data_urls: await Promise.all(photos.slice(0, 2).map((photo) => projectImageDataUrl(photo.dataUrl, API_BASE))),
          revision_text: revisionText,
          finish_schedule: revisionSchedule,
          vastu_enabled: vastuEnabled,
        }),
      });
      const payload = await parseResponse(response);
      const nextConcept = payload.image_data_url ? payload : sourceDesign.concept_image ?? payload;
      const nextHistory = payload.concept_history ?? sourceDesign.concept_history ?? [];
      setConceptImage(nextConcept);
      setSelectedRevisionId(payload.revision_id ?? "");
      setDesign({
        ...sourceDesign,
        source_images: photos.length ? photos.slice(0, 2).map((photo) => photo.dataUrl) : sourceDesign.source_images,
        concept_image: nextConcept,
        concept_history: nextHistory,
        last_revision_request: payload.image_data_url ? "" : sourceDesign.last_revision_request,
      });
      return payload as ConceptImage;
    } finally {
      setConceptLoading(false);
    }
  }

  function startNewProject() {
    if (routeId) {
      router.push("/workspace#new-project");
      return;
    }
    const preferredUnit = homeowner?.preferred_units && units.includes(homeowner.preferred_units)
      ? homeowner.preferred_units : "ft";
    setCurrentProjectId(newProjectId());
    setSessionId("");
    setDesign(null);
    setConceptImage(null);
    setSelectedRevisionId("");
    setConceptLoading(false);
    restoreIntake({
      step: 0, photos: [], roomType: "living_room", unit: preferredUnit,
      width: convertRoomUnit(14, "ft", preferredUnit),
      depth: convertRoomUnit(18, "ft", preferredUnit),
      height: convertRoomUnit(10, "ft", preferredUnit),
      budget: presetBudgetNumber, budgetInput: String(presetBudgetNumber),
      selectedStyles: ["Modern"], selectedPreferences: ["More storage", "Natural light", "Greenery"],
      vastuEnabled: false, mainDoor: "N", compass: "N",
    });
    setActiveTab("shopping");
    setProgress("planning");
    setError("");
    setWarning("");
    setChatInput("Make this calmer and keep the same budget.");
    setDraftError("");
    highlightWorkspace();
  }

  function highlightWorkspace() {
    const region = productMain.current;
    if (!region) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    region.scrollIntoView({ behavior: reducedMotion ? "instant" : "smooth", block: "nearest" });
    region.focus({ preventScroll: true });
    region.animate(
      [{ outline: "3px solid #4c8465" }, { outline: "3px solid transparent" }],
      { duration: reducedMotion ? 250 : 1000 },
    );
  }

  async function deleteProject(projectId: string, projectName: string, hasSavedDesign: boolean) {
    if (!window.confirm(`Delete ${projectName} and its complete chat and design history? This cannot be undone.`)) return;
    setDeletingProjectId(projectId);
    setError("");
    setWarning("");
    try {
      await draftWrites.current;
      if (hasSavedDesign) {
        const response = await apiFetch(`/api/projects/${encodeURIComponent(projectId)}`, { method: "DELETE" });
        await parseResponse(response);
        setStoredProjects((current) => current.filter((project) => project.project_id !== projectId));
      }
      if (homeowner && drafts.some((draft) => draft.id === projectId)) {
        await deleteProjectDraft(homeowner.id, projectId);
        setDrafts((current) => current.filter((draft) => draft.id !== projectId));
      }
      setSavedDesigns((current) => current.filter((savedDesign) => savedDesign.project_id !== projectId));
      setProjectChats((current) => {
        const next = { ...current };
        delete next[projectId];
        return next;
      });
      if (projectId === currentProjectId) startNewProject();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete this project.");
    } finally {
      setDeletingProjectId("");
    }
  }

  async function startDesign() {
    if (dimensionError) { setError(dimensionError); return; }
    if (!homeowner) {
      setError("sign_in_required: sign in so YourSpace can save this design to your account");
      return;
    }
    if (design && !displayedConcept?.image_data_url) {
      setLoading(true);
      setError("");
      setWarning("");
      setProgress("designing");
      appendProjectMessage(design.project_id, "assistant", "The room plan is saved. I am generating its first visual now.");
      try {
        const imagePayload = await generateConcept(design);
        setProgress(imagePayload?.mode === "generated" ? "passed" : "error");
        appendProjectMessage(
          design.project_id,
          "assistant",
          imagePayload?.mode === "generated"
            ? "The generated room image is ready and saved as the first version."
            : imagePayload?.notes?.[0] ?? "The image service is not currently available.",
        );
        await refreshSavedDesigns().catch(() => undefined);
      } catch (caught) {
        setProgress("error");
        setError(caught instanceof Error ? caught.message : "Image generation failed.");
      } finally {
        setLoading(false);
      }
      return;
    }
    if (design) {
      await reviseDesign(
        "Create a clearly different coordinated design alternative for this selected version. Keep the exact room architecture, camera, openings, built-ins, functional layout, and exact approved furniture products, but visibly restyle the palette, wall treatment, textiles, curtains, lighting treatment, artwork, plants, and decor.",
        false,
        "variation",
      );
      return;
    }
    createNewSessionAndSendMessage();
    // setLoading(true);
    // setError("");
    // setWarning("");
    // setDesign(null);
    // setConceptImage(null);
    // setSelectedRevisionId("");
    // setProgress("planning");
    // const projectId = currentProjectId;
    // const firstMessage = [
    //   designGoal,
    //   `Dimensions: ${dimensionsLabel}.`,
    //   `Style: ${selectedStyles.join(", ")}.`,
    //   `Preferences: ${selectedPreferences.join(", ")}.`,
    //   `Photo notes: ${photoNotes.join("; ") || "no photos uploaded"}.`,
    //   message,
    // ].join(" ");
    // updateProjectChat(projectId, () => [
    //   newChatMessage("user", firstMessage),
    //   newChatMessage("assistant", "Checking dimensions, budget, style, catalogue items, and room constraints for this project..."),
    // ]);
    // try {
    //   const sessionResponse = await apiFetch("/api/session", {
    //     method: "POST",
    //     headers: { "Content-Type": "application/json" },
    //     body: JSON.stringify({ brief: roomBrief, user_id: homeowner.id, project_id: projectId, project_name: projectName }),
    //   });
    //   console.log("sessionResponse");
    //   console.log(sessionResponse);
    //   const sessionPayload = await parseResponse(sessionResponse);
    //   setSessionId(sessionPayload.session_id);

    //   setProgress("designing");
    //   const chatResponse = await apiFetch("/api/chat", {
    //     method: "POST",
    //     headers: { "Content-Type": "application/json" },
    //     body: JSON.stringify({
    //       session_id: sessionPayload.session_id,
    //       message: firstMessage,
    //       max_retries: 2,
    //     }),
    //   });
    //   setProgress("grounding");
    //   const chatPayload = await parseResponse(chatResponse);
    //   setProgress("checking");
    //   setDesign(chatPayload.design);
    //   await refreshSavedDesigns().catch(() => undefined);
    //   setProgress(chatPayload.design?.status === "failed" ? "failed" : "passed");
    //   appendProjectMessage(projectId, "assistant", "The sourceable plan is ready. I am generating the final room image now.");
    //   const imagePayload = await generateConcept(chatPayload.design);
    //   appendProjectMessage(projectId, "assistant", imagePayload?.mode === "generated" ? "The generated room image is ready." : "The image prompt is ready, but the backend image key is not configured.");
    //   setActiveTab(vastuEnabled ? "vastu" : "shopping");
    //   await refreshSavedDesigns();
    // } catch (caught) {
    //   if (caught instanceof ApiRequestError && caught.design) {
    //     setDesign(caught.design);
    //     await refreshSavedDesigns().catch(() => undefined);
    //   }
    //   setProgress("error");
    //   setError(caught instanceof Error ? caught.message : "general error");
    // } finally {
    //   setLoading(false);
    // }
  }

  async function reviseDesign(
    messageOverride = "",
    refreshProducts = false,
    revisionMode: "targeted" | "variation" = "targeted",
  ) {
    if (!design) return;
    const trimmedMessage = (messageOverride || chatInput).trim();
    if (!trimmedMessage) return;
    setLoading(true);
    setError("");
    setWarning("");
    setProgress("revising");
    const baseRevisionId = selectedRevisionId;
    const projectId = design.project_id || currentProjectId;
    const normalizedRevision = trimmedMessage.toLowerCase();
    const mentionsProduct = slots.some((slot) => normalizedRevision.includes(slot.slot.category.replaceAll("_", " ")))
      || /\b(furniture|furnishings|products|catalogue|sofa|chair|table|bed|desk|rug|mirror|cabinet|shelf|lighting)\b/.test(normalizedRevision);
    const requestsChange = /\b(change|replace|swap|refresh|update|make|different|new|another)\b/.test(normalizedRevision);
    const refreshRequested = refreshProducts || (mentionsProduct && requestsChange);
    appendProjectMessage(projectId, "user", trimmedMessage);
    try {
      const response = await apiFetch(`/api/design/${design.design_id}/revise`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, message: trimmedMessage, max_retries: 2, refresh_products: refreshRequested }),
      });
      const payload = await parseResponse(response);
      setDesign(payload.design);
      await refreshSavedDesigns().catch(() => undefined);
      appendProjectMessage(
        projectId,
        "assistant",
        payload.design.last_product_update || refreshRequested
          ? "I am updating the matching catalogue furniture first, then synchronizing the room image and shopping list."
          : revisionMode === "variation"
            ? "I am creating a visibly different design alternative while keeping this room's architecture and viewpoint fixed."
            : "I am applying only that revision to the current room image. The room shell and approved shopping list will stay fixed.",
      );
      const imagePayload = await generateConcept(payload.design, trimmedMessage, baseRevisionId, revisionMode);
      setProgress(payload.design?.status === "failed" ? "failed" : "passed");
      appendProjectMessage(
        projectId,
        "assistant",
        imagePayload?.mode === "generated"
          ? "The revised generated image is ready and saved as a new version."
          : imagePayload?.notes?.[0] ?? "The revision is saved, but the image service is not currently available. You can retry without losing the request.",
      );
      if (!messageOverride) setChatInput("");
      await refreshSavedDesigns();
    } catch (caught) {
      setProgress("error");
      const message = caught instanceof Error ? caught.message : "Image generation failed.";
      appendProjectMessage(projectId, "assistant", `The revised image was not generated: ${message} Your previous version is still saved and unchanged.`);
      setError(message);
    } finally {
      setLoading(false);
    }
  }

  async function retryPendingRevision() {
    const pendingRevision = design?.last_revision_request?.trim();
    if (!design || !pendingRevision) return;
    setLoading(true);
    setError("");
    setWarning("");
    setProgress("revising");
    try {
      const imagePayload = await generateConcept(design, pendingRevision);
      setProgress(imagePayload?.mode === "generated" ? "passed" : "error");
      appendProjectMessage(
        design.project_id,
        "assistant",
        imagePayload?.mode === "generated"
          ? "The pending revision is now generated and saved as a new version."
          : imagePayload?.notes?.[0] ?? "The image service is still unavailable.",
      );
      await refreshSavedDesigns();
    } catch (caught) {
      setProgress("error");
      setError(caught instanceof Error ? caught.message : "Could not retry this image revision.");
    } finally {
      setLoading(false);
    }
  }

  async function selectAlternative(slot: GroundedSlot, item: CatalogueItem) {
    if (!design || selectingItemId) return;
    setSelectingItemId(item.item_id);
    setError("");
    setWarning("");
    try {
      const response = await apiFetch(`/api/design/${design.design_id}/select-item`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slot_id: slot.slot.slot_id, item_id: item.item_id }),
      });
      const payload = await parseResponse(response);
      setDesign(payload.design);
      updateProjectChat(payload.design.project_id, () => storedMessages(payload.design));
      appendProjectMessage(design.project_id, "assistant", "Furniture updated, fit and budget rechecked. I am refreshing the room image to match the selected item.");
      const imagePayload = await generateConcept(payload.design, `Replace only the ${slot.slot.category} with the newly selected exact catalogue item ${item.title}. Preserve the room, camera, architecture, and every other selected item.`);
      appendProjectMessage(design.project_id, "assistant", imagePayload?.mode === "generated" ? "The room image now matches the updated furniture plan." : "The furniture plan is saved; image generation is waiting for the configured image key.");
      await refreshSavedDesigns();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update this furniture item.");
    } finally {
      setSelectingItemId("");
    }
  }

  async function signOut() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/");
  }

  function openProfile() {
    if (!homeowner) return;
    setProfileDraft({
      name: homeowner.name,
      location: homeowner.location ?? "",
      homeType: homeowner.home_type ?? "apartment",
      preferredUnits: homeowner.preferred_units && units.includes(homeowner.preferred_units) ? homeowner.preferred_units : "ft",
    });
    setProfileError("");
    setProfileOpen(true);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProfileSaving(true);
    setProfileError("");
    try {
      const response = await apiFetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: profileDraft.name.trim(),
          location: profileDraft.location.trim(),
          home_type: profileDraft.homeType,
          preferred_units: profileDraft.preferredUnits,
        }),
      });
      const payload = await parseResponse(response);
      setHomeowner(payload.user);
      if (!design) setUnit(payload.user.preferred_units);
      setProfileOpen(false);
    } catch (caught) {
      setProfileError(caught instanceof Error ? caught.message : "Could not update your profile.");
    } finally {
      setProfileSaving(false);
    }
  }

  async function nextStep(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (draftAction.current || step >= wizardSteps.length - 1) return;
    if (step === 4) commitBudgetInput();
    if (dimensionError) { setError(dimensionError); return; }
    if (routeId) {
      setStep(step + 1);
      return;
    }
    draftAction.current = true;
    setOpeningDraft(true);
    try {
      await openNewDraft({ ...intake, step: step + 1 });
    } catch {
      if (mounted.current) setDraftError("Could not save this project in your browser. Please try again.");
    } finally {
      draftAction.current = false;
      if (mounted.current) setOpeningDraft(false);
    }
  }

  function previousStep() {
    if (step > 0) setStep(step - 1);
  }

  function showVastuResults() {
    setActiveTab("vastu");
    window.requestAnimationFrame(() => document.getElementById("vastu-results")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  if (authLoading) {
    return <section className="ys-app-shell ys-auth-loading" aria-live="polite">Opening your private design studio...</section>;
  }

  if (!homeowner) {
    return (
      <section className="ys-app-shell workspace-login-required">
        <h1>Sign in to open your projects</h1>
        <p>Your saved rooms and recommendations are available only inside your account.</p>
        <Link className="ys-solid-button" href={`/login?next=${encodeURIComponent(routeId ? `/project/${encodeURIComponent(routeId)}` : "/workspace")}`}>Go to sign in</Link>
      </section>
    );
  }

  return (
    <section className="ys-app-shell" aria-label="FormaOS design workspace">
      <div className="ys-brand-row">
        <Link className="ys-logo" href="/">
          <img className="ys-logo-image" src="/yourspace-logo.png" alt="" />
          <strong>YourSpace</strong>
        </Link>
        <div className="ys-user-mini">
          <button className="ys-profile-trigger" type="button" onClick={openProfile} aria-label="Edit homeowner profile">
            <span className="ys-user-avatar" aria-hidden="true">{homeowner.name.slice(0, 1).toUpperCase()}</span>
            <span><strong>{homeowner.name}</strong><small>{homeowner.location || homeowner.email}</small></span>
          </button>
          <button className="ys-signout-button" type="button" onClick={signOut}>Sign out</button>
        </div>
      </div>

      <div className="ys-product-layout">
        <aside className="ys-project-rail" aria-label="Your projects">
          <button className="ys-new-project" type="button" onClick={startNewProject} disabled={openingDraft}>+ New project</button>
          <div className="ys-project-rail-heading"><strong>Projects</strong><span>{projectCards.length}</span></div>
          <div className="ys-project-rail-list">
            {projectCards.length ? projectCards.map((savedProject) => (
              <div key={savedProject.projectId} className={`ys-project-row ${savedProject.projectId === currentProjectId ? "active" : ""}`}>
                <Link
                  className="ys-project-open"
                  href={`/project/${encodeURIComponent(savedProject.routeId)}`}
                  aria-current={savedProject.routeId === routeId ? "page" : undefined}
                >
                  <img src={savedProject.preview} alt="" onError={(event) => { event.currentTarget.src = "/product-placeholder.svg"; }} />
                  <span><strong>{savedProject.name}</strong><small>{savedProject.detail}</small></span>
                </Link>
                <button
                  className="ys-project-delete"
                  type="button"
                  onClick={() => deleteProject(savedProject.projectId, savedProject.name, savedProject.hasSavedDesign)}
                  disabled={deletingProjectId === savedProject.projectId}
                  aria-label={`Delete ${savedProject.name} chat and project`}
                  title="Delete chat"
                >
                  {deletingProjectId === savedProject.projectId ? "..." : "Delete"}
                </button>
              </div>
            )) : <p>No saved projects yet. Start with your first room.</p>}
          </div>
        </aside>

        <div className="ys-product-main" ref={productMain} tabIndex={-1}>
          {draftError ? <p className="workspace-error" role="alert">{draftError}</p> : null}
          {routeError ? (
            <section className="ys-wizard-card">
              <h1>Could not open this project</h1>
              <p role="alert">{routeError}</p>
              <Link href="/workspace">Back to workspace</Link>
            </section>
          ) : <>
            <div className="ys-stepper" aria-label="Design intake progress">
              {wizardSteps.map((label, index) => (
                <button key={label} type="button" disabled={index > step} className={index === step ? "active" : index < step ? "done" : ""} onClick={() => { if (index <= step) setStep(index); }}>
                  <span>{index + 1}</span>
                  {label}
                </button>
              ))}
            </div>

            <div className="ys-progress-markers" aria-hidden="true">
              {progressStates.map((state) => (
                <span key={state}>{state}</span>
              ))}
              <span>Versioned concept history</span>
              <span>Design workspace tabs</span>
              <span>Shopping list</span>
              <span>Empty design state</span>
            </div>

            {step < 5 ? (
              <form className="ys-wizard-card" noValidate={step === 0} onSubmit={nextStep}>
                {step === 0 ? (
                  <section className="ys-step-layout">
                    <div>
                      <h1>Let's get to know your space</h1>
                      <p>Upload photos and add room dimensions.</p>
                      <input ref={photoInput} type="file" accept="image/*,.heic,.heif" multiple hidden disabled={openingDraft || photos.length >= 4} onChange={(event) => {
                        void handlePhotos(event.target.files);
                        event.target.value = "";
                      }} />
                      <button
                        type="button"
                        className="ys-upload"
                        aria-label={photos.length ? "Add more room photos" : "Upload photos"}
                        disabled={openingDraft || photos.length >= 4}
                        onClick={() => photoInput.current?.click()}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => {
                          event.preventDefault();
                          if (openingDraft) return;
                          const imageFiles = Array.from(event.dataTransfer.files).filter(
                            (file) => file.type.startsWith("image/") || /\.hei[cf]$/i.test(file.name),
                          );
                          void handlePhotos(imageFiles);
                        }}
                      >
                        {photos[0] ? (
                          <img src={projectImageSrc(photos[0].dataUrl, API_BASE)} alt="Uploaded room photo 1" />
                        ) : (
                          <span>
                            <strong>Upload photos</strong>
                            <small>Drag and drop or click to browse</small>
                          </span>
                        )}
                      </button>
                      <div className="ys-photo-strip">
                        {photos.slice(1).map((photo, index) => (
                          <img key={`${photo.name}-${index}`} src={projectImageSrc(photo.dataUrl, API_BASE)} alt={`Uploaded room photo ${index + 2}`} />
                        ))}
                        {!photos.length && (
                          <div className="ys-photo-empty">Upload photos of your actual room before generating.</div>
                        )}
                        {photos.length < 4 && (
                          <button type="button" disabled={openingDraft} onClick={() => photoInput.current?.click()}>+ Add more</button>
                        )}
                      </div>
                    </div>
                    <div className="ys-form-grid">
                      <strong>Room dimensions</strong>
                      <div className="ys-dimension-units wide" role="group" aria-labelledby="room-unit-label">
                        <span id="room-unit-label">Select Unit</span>
                        <div>
                          {units.map((option) => (
                            <label key={option}>
                              <input type="radio" name="room-unit" value={option} checked={unit === option} onChange={() => {
                                setWidthInput(widthInput === "" ? "" : String(convertRoomUnit(width, unit, option).toFixed(2)));
                                setDepthInput(depthInput === "" ? "" : String(convertRoomUnit(depth, unit, option).toFixed(2)));
                                setHeightInput(heightInput === "" ? "" : String(convertRoomUnit(height, unit, option).toFixed(2)));
                                setUnit(option);
                              }} />
                              {option}
                            </label>
                          ))}
                        </div>
                      </div>
                      {([
                        { field: "depth", label: "Length", value: depthInput, setValue: setDepthInput },
                        { field: "width", label: "Width", value: widthInput, setValue: setWidthInput },
                        { field: "height", label: "Height", value: heightInput, setValue: setHeightInput },
                      ] as const).map(({ field, label, value, setValue }) => {
                        const id = `room-${field}`;
                        const fieldError = dimensionFieldErrors[field];
                        return (
                          <div key={field} className="flex min-w-0 flex-col gap-1.5">
                            <label htmlFor={id} className="text-[13px] font-semibold tracking-wide text-slate-600">
                              {label}
                            </label>

                            <div
                              data-invalid={Boolean(fieldError)}
                              className={`flex h-12 items-center rounded-xl border bg-white pl-4 pr-1.5 shadow-sm transition
        focus-within:ring-4
        ${fieldError
                                  ? "border-red-500 focus-within:ring-red-100"
                                  : "border-slate-200 hover:border-slate-300 focus-within:border-emerald-600 focus-within:ring-emerald-600/15"}`}
                            >
                              <input
                                id={id}
                                type="number"
                                step={1}
                                value={value}
                                style={{ width: `${Math.max(String(value).length, 1)}ch` }}
                                aria-invalid={Boolean(fieldError)}
                                aria-describedby={fieldError ? `${id}-unit ${id}-error` : `${id}-unit`}
                                onChange={(event) => setValue(event.target.value.replace(/^0+(?=\d)/, ""))}
                                className="min-w-[1ch] max-w-full border-0 bg-transparent p-0 font-mono text-lg font-semibold
          tabular-nums text-slate-900 outline-none ring-0 focus:ring-0
          [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                              />
                              <span id={`${id}-unit`} className="ml-1 select-none font-sans text-sm font-medium text-slate-400">
                                {unit}
                              </span>

                              <div className="ml-auto flex flex-col overflow-hidden rounded-md bg-slate-100">
                                <button
                                  type="button"
                                  aria-label={`Increase ${label.toLowerCase()}`}
                                  onClick={() => setValue((Number(value) + 1).toFixed(2))}
                                  className="grid h-[22px] w-6 place-items-center text-slate-500 transition
                                  hover:bg-slate-200 hover:text-slate-900 active:bg-slate-300
                                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600"
                                >
                                  <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M2 6.5 5 3.5l3 3" />
                                  </svg>
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Decrease ${label.toLowerCase()}`}
                                  onClick={() => setValue((Math.max(Number(value) - 1, 0)).toFixed(2))}
                                  className="grid h-[22px] w-6 place-items-center text-slate-500 transition
                                  hover:bg-slate-200 hover:text-slate-900 active:bg-slate-300
                                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600"
                                >
                                  <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M2 3.5 5 6.5l3-3" />
                                  </svg>
                                </button>
                              </div>
                            </div>

                            {fieldError && (
                              <small id={`${id}-error`} role="alert" className="text-xs font-medium leading-snug text-red-600 [overflow-wrap:anywhere]">
                                {fieldError}
                              </small>
                            )}
                          </div>
                        );
                      })}
                      <label className="wide">
                        Room type
                        <select value={roomType} onChange={(event) => setRoomType(event.target.value)}>
                          <option value="living_room">Living room</option>
                          <option value="bedroom">Master bedroom</option>
                          <option value="study">Home office</option>
                          <option value="kitchen">Kitchen</option>
                          <option value="bathroom">Bathroom</option>
                          <option value="dining_room">Dining room</option>
                        </select>
                      </label>
                    </div>
                  </section>
                ) : null}

                {step === 1 ? (
                  <section>
                    <h1>What's your style?</h1>
                    <p>Choose up to 3 styles you love.</p>
                    <div className="ys-style-grid">
                      {styleCards.map((styleCard) => (
                        <button key={styleCard.label} type="button" className={selectedStyles.includes(styleCard.label) ? "selected" : ""} onClick={() => toggleOption(styleCard.label, selectedStyles, setSelectedStyles, 3)}>
                          <img src={styleCard.imageSrc} alt={`${styleCard.label} interior style`} />
                          <span>{styleCard.label}</span>
                          <small>{styleCard.cues}</small>
                          <span className="ys-style-swatches" aria-label={`${styleCard.label} colour palette`}>
                            {styleCard.palette.map((colour) => <i key={colour.hex} style={{ backgroundColor: colour.hex }} title={`${colour.name} ${colour.hex}`} />)}
                          </span>
                        </button>
                      ))}
                    </div>
                    <div className="ys-selected-palette" aria-label="Selected design colour direction">
                      <strong>{leadStylePalette?.label ?? "Selected"} lead palette</strong>
                      <div>
                        {(leadStylePalette?.palette ?? []).map((colour, index) => (
                          <span key={`${colour.hex}-${index}`}><i style={{ backgroundColor: colour.hex }} /><small>{colour.name}</small></span>
                        ))}
                      </div>
                    </div>
                  </section>
                ) : null}

                {step === 2 ? (
                  <section>
                    <h1>What matters most to you?</h1>
                    <p>Select your preferences.</p>
                    <div className="ys-pref-grid">
                      {preferenceOptions.map((option) => (
                        <button key={option} type="button" className={selectedPreferences.includes(option) ? "selected" : ""} onClick={() => toggleOption(option, selectedPreferences, setSelectedPreferences)}>
                          <span>{option.slice(0, 2)}</span>
                          {option}
                        </button>
                      ))}
                    </div>
                  </section>
                ) : null}

                {step === 3 ? (
                  <section className="ys-vastu-step">
                    <div className="vastu-disclaimer">
                      Note: YourSpace treats Vastu as opt-in traditional guidance only.
                      It is not a scientific guarantee, architectural certification, safety review, legal advice, or a promise of any outcome.
                      We do not apply these rules unless the user explicitly enables Vastu guidance in the room brief.
                    </div>
                    <div className="ys-vastu-step-heading">
                      <div className="eyebrow-container"><span className="eyebrow">Placement intelligence</span><h1 style={{ marginBottom: '0px' }}>Design with Vastu guidance?</h1><p>Set the room orientation used for furniture placement and the final Vastu score.</p></div>
                      <label className="ys-vastu-toggle">
                        <input type="checkbox" checked={vastuEnabled} onChange={(event) => setVastuEnabled(event.target.checked)} />
                        <span aria-hidden="true" />
                        <strong>{vastuEnabled ? "Vastu on" : "Vastu off"}</strong>
                      </label>
                    </div>
                    <div className={vastuEnabled ? "ys-vastu-config" : "ys-vastu-config disabled"}>
                      <div>
                        <strong>Main door direction</strong>
                        <p>Select where the room entrance sits.</p>
                        <div className="ys-direction-grid" aria-label="Main door direction">
                          {["NW", "N", "NE", "W", "C", "E", "SW", "S", "SE"].map((direction) => (
                            <button key={direction} type="button" disabled={!vastuEnabled || direction === "C"} className={mainDoor === direction ? "selected" : ""} onClick={() => setMainDoor(direction as Direction)}>{direction === "C" ? "Center" : direction}</button>
                          ))}
                        </div>
                      </div>
                      <div className="ys-vastu-principles">
                        <strong>Placement priorities</strong>
                        <div><span>NE</span><p><b>Light & calm</b>Natural light, plants, and open visual space.</p></div>
                        <div><span>SW</span><p><b>Stability</b>Heavy storage and anchored furniture.</p></div>
                        <div><span>C</span><p><b>Clear center</b>Unblocked circulation through the room.</p></div>
                        <label>North reference<select disabled={!vastuEnabled} value={compass} onChange={(event) => setCompass(event.target.value as Direction)}>{directions.filter((direction) => direction !== "C").map((direction) => <option key={direction} value={direction}>{direction}</option>)}</select></label>
                      </div>
                    </div>
                  </section>
                ) : null}

                {step === 4 ? (
                  <section className="ys-budget-step">
                    <h1>What's your budget?</h1>
                    <p>Set your comfortable budget range.</p>
                    <label className="ys-budget-input-wrap">
                      <span>INR</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={MIN_BUDGET}
                        max={MAX_BUDGET}
                        step={1000}
                        value={budgetInput}
                        onChange={(event) => updateBudgetInput(event.target.value)}
                        onBlur={commitBudgetInput}
                        aria-label="Interior design budget in Indian rupees"
                      />
                    </label>
                    <div className="ys-budget-value" aria-live="polite">{formatCurrency(budget)}</div>
                    <input
                      type="range"
                      min={MIN_BUDGET}
                      max={MAX_BUDGET}
                      step={BUDGET_STEP}
                      value={budget}
                      onChange={(event) => updateBudgetFromSlider(Number(event.target.value))}
                      aria-label="Budget slider"
                    />
                    <div className="ys-range-labels">
                      <span>{formatCurrency(MIN_BUDGET)}</span>
                      <span>{formatCurrency(MAX_BUDGET)}</span>
                    </div>
                    <p className="ys-hint">We'll recommend furniture items that fit your budget.</p>
                  </section>
                ) : null}

                <div className="ys-wizard-actions">
                  {step > 0 ? <button className="secondary-button" type="button" onClick={previousStep}>Back</button> : <span />}
                  <button className="primary-button" type="submit" disabled={openingDraft || Boolean(dimensionError)}>Next</button>
                </div>
              </form>
            ) : (
              <section className="ys-review-grid">
                <div className="ys-review-card">
                  <h1>Almost there!</h1>
                  <p>Review your details before we design.</p>
                  <dl>
                    <div><dt>Room type</dt><dd>{roomType.replaceAll("_", " ")}</dd></div>
                    <div><dt>Dimensions</dt><dd>{dimensionsLabel}</dd></div>
                    <div><dt>Style</dt><dd>{selectedStyles.join(", ")}</dd></div>
                    <div className="ys-review-palette"><dt>Palette</dt><dd>{leadStylePalette
                      ? leadStylePalette.palette.map((colour) => <i key={colour.hex} role="img" aria-label={`${colour.name} ${colour.hex}`} style={{ backgroundColor: colour.hex }} title={`${colour.name} ${colour.hex}`} />)
                      : "No style selected"}</dd></div>
                    <div><dt>Preferences</dt><dd>{selectedPreferences.join(", ")}</dd></div>
                    <div><dt>Vastu</dt><dd>{vastuEnabled ? `Enabled · door ${mainDoor} · compass ${compass}` : "Not requested"}</dd></div>
                    <div><dt>Budget</dt><dd>{formatCurrency(budget)}</dd></div>
                  </dl>
                  <div className="ys-wizard-actions">
                    <button className="secondary-button" type="button" onClick={previousStep}>Back</button>
                    <button className="primary-button" type="button" onClick={startDesign} disabled={loading || Boolean(dimensionError)}>
                      {loading ? "Generating..." : design ? displayedConcept?.image_data_url ? "Regenerate selected version" : "Generate room image" : "Generate designs"}
                    </button>
                  </div>
                  {error ? <div className="workspace-error" role="alert">{error}</div> : null}
                  {warning ? <div className="workspace-warning" role="alert">
                    {warning.split('\n').map((line, index) => (
                      <span key={index}>
                        {line}
                        <br />
                      </span>
                    ))}
                  </div> : null}
                </div>

                <div className="ys-chat-card" aria-label="Project chat">
                  <div className="ys-projects-heading">
                    <h2>Project Chat</h2>
                    <span>{projectName}</span>
                  </div>
                  <div className="ys-chat-thread">
                    {activeProjectMessages.length ? activeProjectMessages.map((chatMessage) => (
                      <article key={chatMessage.id} className={chatMessage.role === "user" ? "ys-chat-message user" : "ys-chat-message assistant"}>
                        <span>{chatMessage.role === "user" ? "You" : "YourSpace"}</span>
                        <p>{chatMessage.text}</p>
                      </article>
                    )) : (
                      <div className="ys-chat-empty">This project has its own chat. Generate a design or load a saved project to start.</div>
                    )}
                    {conceptLoading ? (
                      <article className="ys-chat-message assistant ys-chat-generating" aria-label="Image generation in progress">
                        <span>YourSpace</span>
                        <div className="ys-chat-generation-preview" aria-hidden="true"><i /><i /><i /></div>
                        <p>{progress === "revising" ? "Applying your revision while preserving this room and its approved items." : "Generating the room design from your photo and approved shopping list."}</p>
                      </article>
                    ) : null}
                  </div>
                </div>

                <div className="ys-results-card">
                  <div className="workspace-toolbar">
                    <div>
                      <span className="eyebrow">Checked design</span>
                      <h1>{design ? "Generated concept" : "Waiting for design"}</h1>
                    </div>
                    <div className="workspace-facts" aria-label="Core plan facts">
                      <span>{widthCm} x {depthCm} cm</span>
                      <span>{design ? formatCurrency(backendTotal) : "No total"} total</span>
                      <span>{budgetStatus} budget</span>
                    </div>
                  </div>

                  {!design ? (
                    <div className="workspace-empty-state" aria-label="Empty design state">Your generated concept, selected items, checks, and saved version appear here.</div>
                  ) : null}

                  <section className="concept-panel" aria-label="Generated interior concept">
                    <div className="concept-heading">
                      <div>
                        <span className="eyebrow">Final visual concept</span>
                        <h2>{conceptLoading ? "Generating image" : selectedRevision?.label ?? (hasConceptImage ? "Generated image" : "Room image")}</h2>
                      </div>
                      <span className={hasConceptImage && !conceptLoading ? "status hard" : "status soft"}>{conceptLoading ? "Working" : hasConceptImage ? "Image ready" : "Image unavailable"}</span>
                    </div>
                    {conceptHistory.length ? (
                      <div className="concept-version-toolbar" aria-label="Design version navigation">
                        <button type="button" disabled={selectedRevisionIndex <= 0} onClick={() => setSelectedRevisionId(conceptHistory[selectedRevisionIndex - 1]?.revision_id ?? "")}>Previous</button>
                        <span><strong>{selectedRevision?.label}</strong><small>Version {selectedRevisionIndex + 1} of {conceptHistory.length}</small></span>
                        <button type="button" disabled={selectedRevisionIndex < 0 || selectedRevisionIndex >= conceptHistory.length - 1} onClick={() => setSelectedRevisionId(conceptHistory[selectedRevisionIndex + 1]?.revision_id ?? "")}>Next</button>
                      </div>
                    ) : null}
                    {conceptLoading ? (
                      <div className="concept-loading-card" aria-label="Image generation in progress">
                        <div className="concept-loading-frame">
                          <span />
                          <span />
                          <span />
                        </div>
                        <p>Generating your room image</p>
                      </div>
                    ) : null}
                    {!conceptLoading && displayedImageSrc && comparisonImage ? (
                      <div className="concept-comparison" aria-label="Compare the selected design with its previous version">
                        <BeforeAfterSlider
                          beforeSrc={projectImageSrc(comparisonImage, API_BASE)}
                          afterSrc={displayedImageSrc}
                          beforeAlt={previousConceptImage ? "Previous generated design version" : "Uploaded room before redesign"}
                          afterAlt="Selected generated design version"
                          className="concept-before-after"
                        />
                      </div>
                    ) : null}
                    {!conceptLoading && displayedImageSrc && !comparisonImage ? (
                      <img className="concept-image" src={displayedImageSrc} alt="Generated interior design concept" />
                    ) : null}
                    {!conceptLoading && imageDownload ? (
                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <a className="primary-button" href={imageDownload} download={imageFilename}>Download Image</a>
                      </div>
                    ) : null}
                    {!conceptLoading && design && !hasConceptImage ? (
                      <p className="workspace-empty-state">
                        {displayedConcept?.mode === "generated"
                          ? "The image for this saved version is unavailable. Use Generate room image to create a new one."
                          : "A room image is not available yet. Use Generate room image to try again."}
                      </p>
                    ) : null}
                    {!conceptLoading && design && displayedConcept?.image_data_url ? (
                      <MarbleWorldPanel
                        key={`${design.design_id}:${displayedConcept.image_data_url}`}
                        designId={design.design_id}
                        imageDataUrl={displayedConcept.image_data_url}
                        displayName={projectName}
                        apiBase={API_BASE}
                      />
                    ) : null}
                    {design ? (
                      <div className="design-intelligence-strip" aria-label="Design summary">
                        <div className="design-palette-summary">
                          <span>Colour direction</span>
                          <strong>{selectedStyles.slice(0, 2).join(" + ")}</strong>
                          <div>{leadStylePalette?.palette.map((colour) => <i key={colour.hex} style={{ backgroundColor: colour.hex }} title={`${colour.name} ${colour.hex}`} />)}</div>
                        </div>
                        <button type="button" className={vastuEnabled ? "vastu-summary active" : "vastu-summary"} onClick={showVastuResults} disabled={!vastuEnabled}>
                          <span>Vastu score</span><strong>{vastuEnabled ? `${vastuScore}/100` : "Off"}</strong><small>{vastuEnabled ? "View placement plan" : "Not requested"}</small>
                        </button>
                        <div><span>Sourceable plan</span><strong>{displayedSlots.length} items</strong><small>{formatCurrency(backendTotal)}</small></div>
                      </div>
                    ) : null}
                    {conceptHistory.length ? (
                      <section className="concept-revisions" aria-label="All generated design revisions">
                        <div className="concept-revisions-heading">
                          <div><span className="eyebrow">Saved versions</span><h3>Design revisions</h3></div>
                          <span>{conceptHistory.length} {conceptHistory.length === 1 ? "version" : "versions"}</span>
                        </div>
                        <div className="concept-revision-list">
                          {conceptHistory.map((revision) => (
                            <button
                              key={revision.revision_id}
                              type="button"
                              className={revision.revision_id === selectedRevision?.revision_id ? "active" : ""}
                              onClick={() => setSelectedRevisionId(revision.revision_id)}
                            >
                              <img src={projectImageSrc(revision.image_data_url ?? "/product-placeholder.svg", API_BASE)} alt="" />
                              <span><strong>{revision.label}</strong><small>{revision.revision_text}</small></span>
                            </button>
                          ))}
                        </div>
                        <div className="revision-product-set">
                          <div><strong>Furniture saved with this version</strong><span>{displayedProducts.length} catalogue items</span></div>
                          <div className="revision-product-list">
                            {displayedProducts.map((item) => (
                              <article key={`${selectedRevision?.revision_id ?? "current"}-${item.item_id}`}>
                                <img src={safeImagePath(item as CatalogueItem)} alt={item.title} onError={(event) => { event.currentTarget.src = "/product-placeholder.svg"; }} />
                                <span><small>{item.category}</small><strong>{item.title}</strong><code>{item.item_id}</code></span>
                              </article>
                            ))}
                          </div>
                        </div>
                      </section>
                    ) : null}
                    {design ? (
                      <form className="studio-action-row" onSubmit={(event) => { event.preventDefault(); reviseDesign(); }}>
                        <input value={chatInput} onChange={(event) => setChatInput(event.target.value)} aria-label="Revision message" placeholder="Describe one change to this design" />
                        <button className="primary-button" type="submit" disabled={loading || conceptLoading || !chatInput.trim()}>{progress === "revising" || conceptLoading ? "Revising..." : "Send revision"}</button>
                        {design.last_revision_request ? <button className="secondary-button" type="button" disabled={loading || conceptLoading} onClick={retryPendingRevision}>Retry pending image</button> : null}
                        <a
                          className="secondary-button"
                          href={`/design/${design.design_id}/brief${selectedRevision?.revision_id ? `?revision_id=${encodeURIComponent(selectedRevision.revision_id)}` : ""}`}
                        >
                          Export selected version
                        </a>
                        <button className="secondary-button" type="button" disabled={loading || conceptLoading} onClick={() => reviseDesign("Refresh every furniture match for this room, then synchronize the image with the corrected catalogue list. Keep the room architecture and camera angle fixed, but make each visible furniture item match its supplied product reference.", true)}>Refresh furniture & image</button>
                      </form>
                    ) : null}
                  </section>

                  <div className="workspace-tabs" role="tablist" aria-label="Design workspace tabs">
                    {tabs.map((tab) => (
                      <button key={tab} disabled={!design} className={activeTab === tab ? "workspace-tab active" : "workspace-tab"} type="button" onClick={() => { if (design) setActiveTab(tab); }}>
                        {tab === "vastu" ? `Vastu & checks${vastuEnabled ? ` · ${vastuScore}` : ""}` : "Shopping & materials"}
                      </button>
                    ))}
                  </div>

                  {activeTab === "vastu" ? (
                    <div className="design-checks-panel" id="vastu-results" aria-label="Vastu and project design checks">
                      <div className="design-checks-heading">
                        <div><span className="eyebrow">Practical review</span><h2>What YourSpace checked</h2></div>
                        <span className={design?.critic_verdict.passed ? "status hard" : "status soft"}>{design?.critic_verdict.passed ? "Ready to use" : "Needs attention"}</span>
                      </div>
                      <div className="design-check-grid">
                        {[
                          { label: "Room fit", status: design?.critic_verdict.fit.status, passLabel: "Fits room", failLabel: "Review size", warnLabel: "Check fit", note: design?.critic_verdict.fit.notes.join(" ") || `${slots.length} selected items stay within their approved room footprints.` },
                          { label: "Budget", status: design?.critic_verdict.budget.status, passLabel: "On budget", failLabel: "Over budget", warnLabel: "Review", note: design?.critic_verdict.budget.notes.join(" ") || `${formatCurrency(backendTotal)} total stays within your ${formatCurrency(budget)} budget.` },
                          { label: "Real products", status: design?.critic_verdict.sourceability.status, passLabel: "Verified", failLabel: "Missing item", warnLabel: "Review", note: design?.critic_verdict.sourceability.notes.join(" ") || "Every selected furniture item has a catalogue ID, dimensions, price, and product image." },
                          { label: "Vastu guidance", status: design?.critic_verdict.vastu.status, passLabel: "Aligned", failLabel: "Review", warnLabel: "Advisory", skippedLabel: "Not requested", note: design?.critic_verdict.vastu.notes.join(" ") || (vastuEnabled ? "The selected placement plan has no blocking Vastu concerns." : "Vastu was not requested for this project.") },
                        ].map((check) => (
                          <article key={check.label}>
                            <span className={check.status === "pass" ? "check-dot pass" : check.status === "fail" ? "check-dot fail" : "check-dot warn"} aria-hidden="true" />
                            <div><strong>{check.label}</strong><p>{check.note}</p></div>
                            <b>{check.status === "pass" ? check.passLabel : check.status === "fail" ? check.failLabel : check.status === "warn" ? check.warnLabel : check.status === "skipped" ? check.skippedLabel ?? "Not required" : "Waiting"}</b>
                          </article>
                        ))}
                      </div>
                      {vastuEnabled ? (
                        <div className="workspace-vastu-panel">
                          <ZoneGrid items={zoneItems} />
                          <aside className="vastu-notes">
                            <div className="score-card"><strong>{vastuScore}</strong><p>Vastu placement score</p></div>
                            {ruleResults.slice(0, 4).map((rule) => (
                              <article className="workspace-rule-card" key={`${rule.rule_id}-${rule.item_id}`}><strong>{rule.status === "pass" ? "Placed well" : "Review placement"}</strong><p>{rule.note}</p><p>{rule.rationale}</p></article>
                            ))}
                          </aside>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {activeTab === "shopping" ? (
                    <div className="workspace-shopping-panel" aria-label="Shopping list">
                      <div className="budget-panel workspace-budget">
                        <div><span>Total</span><strong>{formatCurrency(backendTotal)}</strong></div>
                        <div><span>Budget</span><strong>{formatCurrency(budget)}</strong></div>
                        <div className="budget-bar" aria-label="Budget bar status"><span style={{ width: `${budgetPercent}%` }} /></div>
                        <p>{budgetStatus} budget. Displayed total {exactTotal ? "matches" : "does not match"} backend item sum.</p>
                      </div>
                      <div className="shopping-list">
                        {displayedSlots.map((slot) => {
                          const item = slot.selected_item as CatalogueItem;
                          const revisionProduct = item as RevisionProduct;
                          const vastuBadge = design?.critic_verdict.vastu_result?.item_results.find((result) => result.item_id === item.item_id)?.badge;
                          const imageMatchLabel = revisionProduct.imageMatch === "closest_catalogue_match"
                            ? "closest visual match"
                            : revisionProduct.imageMatch === "not_visible"
                              ? "planned · not clearly visible"
                              : "selected and fit checked";
                          return (
                            <article className="product-row shopping-product" key={`shopping-${item.item_id}`}>
                              <img className="shopping-product-image" src={safeImagePath(item)} alt={item.title} onError={(event) => { event.currentTarget.src = "/product-placeholder.svg"; }} />
                              <div className="shopping-product-copy">
                                <div className="shopping-product-heading">
                                  <div><span className="product-category">{slot.slot.category}</span><h3>{item.title}</h3></div>
                                  <strong>{formatCurrency(item.price_inr * (slot.slot.quantity ?? 1))}{(slot.slot.quantity ?? 1) > 1 ? ` (${slot.slot.quantity}  x  ${formatCurrency(item.price_inr)})` : ""}</strong>
                                </div>
                                <p className="shopping-item-id">Catalogue ID {item.item_id} · {imageMatchLabel}</p>
                                <dl className="shopping-product-specs">
                                  <div><dt>Dimensions</dt><dd>{item.width_cm} × {item.depth_cm} × {item.height_cm ?? "n/a"} cm</dd></div>
                                  <div><dt>Material</dt><dd>{item.material ?? "Not specified"}</dd></div>
                                  <div><dt>Colour</dt><dd>{item.color ?? "Not specified"}</dd></div>
                                  <div><dt>Placement</dt><dd>Zone {slot.placement_zone}{vastuEnabled ? ` · ${vastuBadge ?? design?.critic_verdict.vastu.status}` : ""}</dd></div>
                                </dl>
                                <p className="shopping-product-reason">{slot.slot.style_text || `${selectedStyles.join(" and ")} styling`} · approved for a maximum {slot.constraints?.max_width_cm ?? item.width_cm} × {slot.constraints?.max_depth_cm ?? item.depth_cm} cm footprint.</p>
                                <div className="shopping-product-actions">
                                  <a href={productSearchUrl(item)} target="_blank" rel="noreferrer">Find similar product</a>
                                  <span>{revisionProduct.imageMatch === "closest_catalogue_match"
                                    ? "Selected by comparing this catalogue image with the visible object in the generated room."
                                    : revisionProduct.imageMatch === "not_visible"
                                      ? "This planned item remains in the room specification but cannot be verified in this render."
                                      : "This catalogue selection was supplied to the image model as a product reference."}</span>
                                </div>
                                {slot.alternatives.length ? (
                                  <div className="shopping-alternatives">
                                    <span>Approved alternatives</span>
                                    <div>
                                      {slot.alternatives.slice(0, 3).map((alternative) => (
                                        <button key={alternative.item_id} type="button" disabled={Boolean(selectingItemId)} onClick={() => selectAlternative(slot, alternative)}>
                                          <img src={safeImagePath(alternative)} alt="" onError={(event) => { event.currentTarget.src = "/product-placeholder.svg"; }} />
                                          <span>{alternative.title}</span>
                                          <strong>{selectingItemId === alternative.item_id ? "Updating..." : "Use this"}</strong>
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                ) : null}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                      <section className="finish-schedule" aria-label="Complete materials and decor schedule">
                        <div>
                          <span className="eyebrow">Complete material list</span>
                          <h2>Finishes, styling, and decor</h2>
                          {finishSchedule.some((item) => item.colourSource === "generated_image") ? (
                            <p className="finish-schedule-source">Colours sampled from {selectedRevision?.label ?? "the selected design"}</p>
                          ) : null}
                        </div>
                        <div className="finish-schedule-grid">
                          {finishSchedule.map((item) => {
                            const visualCategory = item.category === "Paintings & wall art" || item.category === "Wall art" || item.category === "Bedding";
                            const visualLabel = item.category === "Bedding" ? "bedding" : "painting";
                            return (
                              <article key={item.category}>
                                <div className="finish-heading"><span>{item.category}</span><i style={{ backgroundColor: item.hex }} aria-label={`${item.colourName} ${item.hex}`} /></div>
                                <h3>{item.recommendation}</h3>
                                {visualCategory && displayedImageSrc ? (
                                  <details className="finish-visual-disclosure">
                                    <summary>View {visualLabel} in design</summary>
                                    <DesignElementPreview imageSrc={displayedImageSrc} crop={item.imageCrop} alt={`${item.category} shown in the selected design`} />
                                  </details>
                                ) : null}
                                <p className="finish-colour"><b>{item.colourName}</b><code>{item.hex}</code></p>
                                <strong>{item.quantity}</strong>
                                <p>{item.note}</p>
                                <a href={item.link} target="_blank" rel="noreferrer">{item.linkLabel}</a>
                              </article>
                            );
                          })}
                        </div>
                      </section>
                    </div>
                  ) : null}
                </div>
              </section>
            )}
          </>}
        </div>
      </div>
      {profileOpen ? (
        <div className="ys-profile-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setProfileOpen(false); }}>
          <section className="ys-profile-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-title">
            <div className="ys-profile-heading">
              <div><span className="eyebrow">Homeowner account</span><h2 id="profile-title">Edit profile</h2></div>
              <button type="button" onClick={() => setProfileOpen(false)} aria-label="Close profile">×</button>
            </div>
            <form onSubmit={saveProfile}>
              <label>Full name<input required minLength={2} maxLength={80} value={profileDraft.name} onChange={(event) => setProfileDraft((current) => ({ ...current, name: event.target.value }))} /></label>
              <label>Email address<input type="email" value={homeowner.email} disabled aria-describedby="profile-email-note" /></label>
              <small id="profile-email-note">Your email remains the sign-in identifier.</small>
              <label>Location<input maxLength={120} value={profileDraft.location} onChange={(event) => setProfileDraft((current) => ({ ...current, location: event.target.value }))} placeholder="City, state or region" /></label>
              <label>Home type<select value={profileDraft.homeType} onChange={(event) => setProfileDraft((current) => ({ ...current, homeType: event.target.value }))}><option value="apartment">Apartment</option><option value="house">House</option><option value="condo">Condo</option><option value="townhouse">Townhouse</option><option value="other">Other</option></select></label>
              <fieldset>
                <legend>Preferred measurements</legend>
                <div className="ys-profile-units">
                  {units.map((option) => <label key={option} className={profileDraft.preferredUnits === option ? "selected" : ""}><input type="radio" name="preferred-units" value={option} checked={profileDraft.preferredUnits === option} onChange={() => setProfileDraft((current) => ({ ...current, preferredUnits: option }))} />{option}</label>)}
                </div>
              </fieldset>
              {profileError ? <p className="workspace-error" role="alert">{profileError}</p> : null}
              <div className="ys-profile-actions"><button className="secondary-button" type="button" onClick={() => setProfileOpen(false)}>Cancel</button><button className="primary-button" type="submit" disabled={profileSaving}>{profileSaving ? "Saving..." : "Save profile"}</button></div>
            </form>
          </section>
        </div>
      ) : null}
    </section>
  );
}
