import type { SpotSummary, TrackBBox, TrackPoint, TrackWaypoint } from '../api/client';

export const MAX_GPX_UPLOAD_BYTES = 10 * 1024 * 1024;
const EARTH_RADIUS_M = 6_371_000;
const ELEVATION_DEADBAND_M = 4;
const LOOP_DISTANCE_THRESHOLD_M = 250;
const MIN_LOOP_LENGTH_M = 500;
const MAX_PREVIEW_DETAIL_POINTS = 450;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export interface ParsedGpxPreview {
  name: string;
  filename: string;
  distanceM: number;
  elevationGainM: number | null;
  elevationLossM: number | null;
  minEleM: number | null;
  maxEleM: number | null;
  start: { lat: number; lng: number };
  end: { lat: number; lng: number };
  bbox: TrackBBox;
  isLoop: boolean;
  pointCount: number;
  points: Array<TrackPoint>;
  waypoints: Array<TrackWaypoint>;
}

export interface NearbySpotMatch {
  spot: SpotSummary;
  distanceM: number;
}

export function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) {
    return '0 m';
  }
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  const km = meters / 1000;
  return km >= 100 ? `${Math.round(km)} km` : `${km.toFixed(1)} km`;
}

export function formatElevation(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) {
    return '—';
  }
  return `${Math.round(meters)} m`;
}

export function formatElevationRange(minEle: number, maxEle: number): string {
  const lo = Math.round(minEle);
  const hi = Math.round(maxEle);
  if (lo === hi) {
    return `${lo} m`;
  }
  return lo < 0 ? `${lo} to ${hi} m` : `${lo}–${hi} m`;
}

export function findNearbySpots(
  coords: { lat: number; lng: number },
  spots: ReadonlyArray<SpotSummary>,
  maxDistanceM = 2000,
): Array<NearbySpotMatch> {
  const matches: Array<NearbySpotMatch> = [];
  for (const spot of spots) {
    const distanceM = haversineM(coords.lat, coords.lng, spot.lat, spot.lng);
    if (distanceM <= maxDistanceM) {
      matches.push({ spot, distanceM });
    }
  }
  matches.sort((a, b) => a.distanceM - b.distanceM);
  return matches.slice(0, 3);
}

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: Array<XmlNode>;
  text: string;
}

function decodeXmlEntities(raw: string): string {
  return raw.replaceAll(/&(#x[\da-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        const code = entity.startsWith('#x')
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
        const validCodePoint =
          Number.isInteger(code) &&
          code >= 0 &&
          code <= 0x10_ff_ff &&
          !(code >= 0xd8_00 && code <= 0xdf_ff);
        return validCodePoint ? String.fromCodePoint(code) : '';
      }
    }
  });
}

function stripNamespace(tag: string): string {
  const idx = tag.indexOf(':');
  return idx === -1 ? tag : tag.slice(idx + 1);
}

function parseXmlAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrPattern = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of raw.matchAll(attrPattern)) {
    const key = match[1];
    const val = match[2] ?? match[3] ?? '';
    if (key) {
      attrs[stripNamespace(key)] = decodeXmlEntities(val);
    }
  }
  return attrs;
}

function findTagEnd(input: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function parseXmlDocument(xmlText: string): XmlNode {
  const input = xmlText.replace(/^\uFEFF/, '');
  const len = input.length;
  let pos = 0;
  const stack: Array<XmlNode> = [];
  let root: XmlNode | null = null;

  while (pos < len) {
    const lt = input.indexOf('<', pos);
    if (lt === -1) {
      const tail = input.slice(pos);
      const top = stack.at(-1);
      if (top && tail.trim()) {
        top.text += decodeXmlEntities(tail);
      }
      break;
    }
    if (lt > pos) {
      const textChunk = input.slice(pos, lt);
      const top = stack.at(-1);
      if (top) {
        top.text += decodeXmlEntities(textChunk);
      }
    }
    if (input.startsWith('<!--', lt)) {
      const end = input.indexOf('-->', lt + 4);
      if (end === -1) {
        throw new Error('This file is not valid GPX XML.');
      }
      pos = end + 3;
      continue;
    }
    if (input.startsWith('<![CDATA[', lt)) {
      const end = input.indexOf(']]>', lt + 9);
      if (end === -1) {
        throw new Error('This file is not valid GPX XML.');
      }
      const top = stack.at(-1);
      if (top) {
        top.text += input.slice(lt + 9, end);
      }
      pos = end + 3;
      continue;
    }
    if (input.startsWith('<?', lt)) {
      const end = input.indexOf('?>', lt + 2);
      if (end === -1) {
        throw new Error('This file is not valid GPX XML.');
      }
      pos = end + 2;
      continue;
    }
    if (input.startsWith('<!', lt)) {
      throw new Error('This file is not valid GPX XML.');
    }

    const gt = findTagEnd(input, lt + 1);
    if (gt === -1) {
      throw new Error('This file is not valid GPX XML.');
    }
    const rawTag = input.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (rawTag.startsWith('/')) {
      const closeName = stripNamespace(rawTag.slice(1).trim());
      const open = stack.pop();
      if (!open || open.name !== closeName) {
        throw new Error('This file is not valid GPX XML.');
      }
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = body.search(/\s/);
    const rawName = spaceIdx === -1 ? body : body.slice(0, spaceIdx);
    const attrPart = spaceIdx === -1 ? '' : body.slice(spaceIdx + 1);
    if (!rawName) {
      throw new Error('This file is not valid GPX XML.');
    }
    const node: XmlNode = {
      name: stripNamespace(rawName),
      attrs: attrPart ? parseXmlAttributes(attrPart) : {},
      children: [],
      text: '',
    };
    const parent = stack.at(-1);
    if (parent) {
      parent.children.push(node);
    } else if (!root) {
      root = node;
    } else {
      throw new Error('This file is not valid GPX XML.');
    }
    if (!selfClosing) {
      stack.push(node);
    }
  }

  if (stack.length > 0 || !root) {
    throw new Error('This file is not valid GPX XML.');
  }
  return root;
}

function directChildText(parent: XmlNode, localName: string): string | null {
  for (const child of parent.children) {
    if (child.name === localName) {
      const text = child.text.trim();
      if (text) {
        return text;
      }
    }
  }
  return null;
}

function parsePointElement(el: XmlNode): { lat: number; lng: number; eleM: number | null } {
  const latStr = el.attrs.lat?.trim() ?? '';
  const lngStr = el.attrs.lon?.trim() ?? '';
  if (!latStr || !lngStr) {
    throw new Error('GPX point is missing lat or lon coordinates.');
  }
  const lat = Number(latStr);
  const lng = Number(lngStr);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new Error('GPX contains invalid coordinates.');
  }
  const eleRaw = directChildText(el, 'ele');
  const eleParsed = eleRaw !== null ? Number(eleRaw) : Number.NaN;
  const eleM =
    Number.isFinite(eleParsed) && eleParsed >= -500 && eleParsed <= 9500 ? eleParsed : null;
  return { lat, lng, eleM };
}

export function parseGpxPreview(xmlText: string, filename = 'track.gpx'): ParsedGpxPreview {
  const root = parseXmlDocument(xmlText);
  if (root.name !== 'gpx') {
    throw new Error('XML root element must be <gpx>.');
  }

  let embeddedName: string | null = null;
  const segments: Array<Array<{ lat: number; lng: number; eleM: number | null }>> = [];

  for (const trk of root.children.filter((el) => el.name === 'trk')) {
    if (!embeddedName) {
      embeddedName = directChildText(trk, 'name');
    }
    for (const seg of trk.children.filter((el) => el.name === 'trkseg')) {
      const pts: Array<{ lat: number; lng: number; eleM: number | null }> = [];
      for (const pt of seg.children.filter((el) => el.name === 'trkpt')) {
        pts.push(parsePointElement(pt));
      }
      if (pts.length > 0) {
        segments.push(pts);
      }
    }
  }

  const trkCount = segments.reduce((sum, s) => sum + s.length, 0);
  if (trkCount < 2) {
    segments.length = 0;
    for (const rte of root.children.filter((el) => el.name === 'rte')) {
      if (!embeddedName) {
        embeddedName = directChildText(rte, 'name');
      }
      const pts: Array<{ lat: number; lng: number; eleM: number | null }> = [];
      for (const pt of rte.children.filter((el) => el.name === 'rtept')) {
        pts.push(parsePointElement(pt));
      }
      if (pts.length > 0) {
        segments.push(pts);
      }
    }
  }

  if (!embeddedName) {
    const meta = root.children.find((el) => el.name === 'metadata');
    if (meta) {
      embeddedName = directChildText(meta, 'name');
    }
  }

  const totalPoints = segments.reduce((sum, s) => sum + s.length, 0);
  if (totalPoints < 2) {
    throw new Error('GPX file must contain at least 2 track or route points.');
  }

  const waypoints: Array<TrackWaypoint> = [];
  for (const wpt of root.children.filter((el) => el.name === 'wpt').slice(0, 200)) {
    const parsed = parsePointElement(wpt);
    const wptName = directChildText(wpt, 'name');
    if (!wptName) {
      continue;
    }
    const desc = directChildText(wpt, 'desc') ?? directChildText(wpt, 'cmt');
    waypoints.push({
      name: wptName.slice(0, 120),
      desc: desc ? desc.slice(0, 400) : null,
      lat: Number(parsed.lat.toFixed(6)),
      lng: Number(parsed.lng.toFixed(6)),
      ele_m: parsed.eleM !== null ? Number(parsed.eleM.toFixed(1)) : null,
    });
  }

  const allPoints: Array<TrackPoint> = [];
  let distM = 0;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  let minLng = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let minEle = Number.POSITIVE_INFINITY;
  let maxEle = Number.NEGATIVE_INFINITY;
  let hasElevation = false;
  let gainM = 0;
  let lossM = 0;

  for (const seg of segments) {
    let prev: { lat: number; lng: number } | null = null;
    let eleAnchor: number | null = null;
    for (const pt of seg) {
      if (prev) {
        distM += haversineM(prev.lat, prev.lng, pt.lat, pt.lng);
      }
      prev = pt;
      minLat = Math.min(minLat, pt.lat);
      maxLat = Math.max(maxLat, pt.lat);
      minLng = Math.min(minLng, pt.lng);
      maxLng = Math.max(maxLng, pt.lng);
      if (pt.eleM !== null) {
        hasElevation = true;
        minEle = Math.min(minEle, pt.eleM);
        maxEle = Math.max(maxEle, pt.eleM);
        if (eleAnchor === null) {
          eleAnchor = pt.eleM;
        } else {
          const delta = pt.eleM - eleAnchor;
          if (delta >= ELEVATION_DEADBAND_M) {
            gainM += delta;
            eleAnchor = pt.eleM;
          } else if (delta <= -ELEVATION_DEADBAND_M) {
            lossM += -delta;
            eleAnchor = pt.eleM;
          }
        }
      }
      allPoints.push({
        lat: Number(pt.lat.toFixed(6)),
        lng: Number(pt.lng.toFixed(6)),
        ele_m: pt.eleM !== null ? Number(pt.eleM.toFixed(1)) : null,
        dist_m: Number(distM.toFixed(1)),
      });
    }
  }

  const first = allPoints[0];
  const last = allPoints.at(-1);
  if (!first || !last) {
    throw new Error('GPX file must contain at least 2 track or route points.');
  }
  const isLoop =
    distM >= MIN_LOOP_LENGTH_M &&
    haversineM(first.lat, first.lng, last.lat, last.lng) <= LOOP_DISTANCE_THRESHOLD_M;

  let sampled: Array<TrackPoint>;
  if (allPoints.length <= MAX_PREVIEW_DETAIL_POINTS) {
    sampled = allPoints;
  } else {
    sampled = [];
    for (let i = 0; i < MAX_PREVIEW_DETAIL_POINTS; i += 1) {
      const idx = Math.floor((i * (allPoints.length - 1)) / (MAX_PREVIEW_DETAIL_POINTS - 1));
      const item = allPoints[idx];
      if (item) {
        sampled.push(item);
      }
    }
  }

  const nameFromFile = filename
    .replace(/^.*[\\/]/, '')
    .replace(/\.gpx$/i, '')
    .replaceAll(/[-_]+/g, ' ')
    .trim();

  return {
    name: (embeddedName || nameFromFile || 'GPX Track').slice(0, 200),
    filename: filename || 'track.gpx',
    distanceM: Number(distM.toFixed(1)),
    elevationGainM: hasElevation ? Number(gainM.toFixed(1)) : null,
    elevationLossM: hasElevation ? Number(lossM.toFixed(1)) : null,
    minEleM: hasElevation ? Number(minEle.toFixed(1)) : null,
    maxEleM: hasElevation ? Number(maxEle.toFixed(1)) : null,
    start: { lat: first.lat, lng: first.lng },
    end: { lat: last.lat, lng: last.lng },
    bbox: { min_lat: minLat, max_lat: maxLat, min_lng: minLng, max_lng: maxLng },
    isLoop,
    pointCount: totalPoints,
    points: sampled,
    waypoints,
  };
}
