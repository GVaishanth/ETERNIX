import type { RoadNetwork } from '../roadTypes';
import { CITY_HIGHWAY_ROW, CITY_NODE_SPACING_METERS, TUNNEL_FIRST_NODE, nodeX, nodeZ } from './cityLayout';
import { HIGHWAY_BOUNDARY_HALF_WIDTH_METERS } from '../../config/roadConfig';

/**
 * The toll gates on the highway row (CITY_HIGHWAY_ROW). Each gate stands at the middle of one street of that row, across
 * the road. The gates are TOLL_GATE_SPACING_NODES node spacings (8 city blocks) apart, so no two stand close. The first
 * gate is on the mountain road (the deck, H-i-row-M, over the tunnel); the others are on the surface highway beyond it.
 * Each gate has its own style (the canopy designs in the reference images).
 */
export const TOLL_GATE_ID_PREFIX = 'toll-gate-deck-';

/** The three canopy styles. The first two follow the reference images; the third is a flat cross-girder gantry. */
export type TollGateStyle = 'wave-canopy' | 'truss-arch' | 'sunset-gantry';

/** Minimum spacing between gates, in node spacings (city blocks). Eight blocks, as asked. */
export const TOLL_GATE_SPACING_NODES = 8;

/**
 * Streets of the highway row that carry a gate, from the west end, with the style of each. The first is the deck street
 * over the tunnel; each later one is TOLL_GATE_SPACING_NODES further east, on the surface highway.
 */
const GATE_STREETS: readonly { i: number; style: TollGateStyle; onDeck: boolean }[] = [
  { i: TUNNEL_FIRST_NODE + 1, style: 'wave-canopy', onDeck: true },
  { i: TUNNEL_FIRST_NODE + 1 + TOLL_GATE_SPACING_NODES, style: 'truss-arch', onDeck: false },
  { i: TUNNEL_FIRST_NODE + 1 + 2 * TOLL_GATE_SPACING_NODES, style: 'sunset-gantry', onDeck: false },
];

export interface TollGateLayout {
  id: string;
  /** The street the gate stands on: H-i-row-M on the deck, H-i-row on the surface highway. */
  streetId: string;
  style: TollGateStyle;
  /** Position of the gate across the deck, in the lattice base domain. Metres. */
  x: number;
  z: number;
  /** Height of the deck road at the gate, metres. */
  y: number;
  /** Half of the road width at the gate, to the outer shoulder edge. The gate arm spans this on each side. */
  halfWidthMeters: number;
}

/**
 * Height of the deck at its middle, metres. The deck can rise between its ports (the east end climbs toward the
 * mountain), so the middle is the mean of the two port heights, not the start height.
 */
function deckHeightAtMiddle(ports: readonly { position: { y: number } }[]): number {
  const [a, b] = ports;
  if (!a || !b) throw new Error('deck street has no two ports');
  return (a.position.y + b.position.y) / 2;
}

/**
 * The gate layouts on a city network. Each gate is across its street, so the car crosses it when it drives along the
 * highway (east or west). A gate whose street the network does not have is left out.
 */
export function tollGateLayouts(network: RoadNetwork): TollGateLayout[] {
  const layouts: TollGateLayout[] = [];
  for (const { i, style, onDeck } of GATE_STREETS) {
    const streetId = onDeck ? `H-${i}-${CITY_HIGHWAY_ROW}-M` : `H-${i}-${CITY_HIGHWAY_ROW}`;
    const deck = network.segments.find((segment) => segment.id === streetId);
    if (!deck) continue;
    layouts.push({
      id: `${TOLL_GATE_ID_PREFIX}${i}`,
      streetId,
      style,
      x: nodeX(i) + CITY_NODE_SPACING_METERS / 2,
      z: nodeZ(CITY_HIGHWAY_ROW),
      y: deckHeightAtMiddle(deck.ports),
      halfWidthMeters: HIGHWAY_BOUNDARY_HALF_WIDTH_METERS,
    });
  }
  return layouts;
}
