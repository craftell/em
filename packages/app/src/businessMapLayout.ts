import { businessLabels, type Business, type BusinessMapModel } from "@emviz/parser/browser";

export const CARD_WIDTH = 260;
export const CARD_HEADER = 62;
export const STORY_ROW = 38;
export const CONDITION_LINE = 18;
const CARD_FOOTER = 10;
const COLUMN_GAP = 110;
const ROW_GAP = 32;
const PASS_HEIGHT = 16;

export type MapCard = {
  business: Business;
  label: string;
  conditions: string[];
  x: number;
  y: number;
  cardTop: number;
  cardHeight: number;
};

/** `through` holds the points an arrow passes in the columns it skips, so that it never runs behind another card. */
export type MapArrow = { from: string; to: string; through: { x: number; y: number }[] };

export type MapLayout = { cards: MapCard[]; arrows: MapArrow[]; unlisted?: { x: number; y: number } };

const cardHeight = (business: Business) => CARD_HEADER + business.storyIds.length * STORY_ROW + CARD_FOOTER;

export function conditionLines(business: Business, names: ReadonlyMap<string, string>): string[] {
  return business.after.flatMap((link) => !link.condition ? []
    : [business.after.length > 1 ? `${link.condition} (after ${names.get(link.feature)})` : link.condition]);
}

export function businessMapLayout(map: BusinessMapModel): MapLayout {
  const names = businessLabels(map.businesses);
  const mapped = map.businesses.filter((business) => business.onMap);
  const byId = new Map(mapped.map((business) => [business.id, business]));
  const ranks = new Map<string, number>();
  const rankOf = (id: string): number => {
    let rank = ranks.get(id);
    if (rank === undefined) {
      rank = Math.max(-1, ...byId.get(id)!.after.map((link) => rankOf(link.feature))) + 1;
      ranks.set(id, rank);
    }
    return rank;
  };
  mapped.forEach((business) => rankOf(business.id));
  // A business and a passing point are told apart by how many parts their key has, so no feature id can meet one.
  const slotOf = (id: string) => JSON.stringify([id]);

  type Slot = { key: string; height: number; previous: string[]; business?: Business; conditions?: string[] };
  const columns: Slot[][] = Array.from({ length: Math.max(-1, ...ranks.values()) + 1 }, () => []);
  const passes = new Map<string, string[]>();
  for (const business of mapped) {
    const rank = ranks.get(business.id)!;
    const conditions = conditionLines(business, names);
    const previous = business.after.map((link) => {
      let last = slotOf(link.feature);
      for (let column = ranks.get(link.feature)! + 1; column < rank; column += 1) {
        const key = JSON.stringify([link.feature, business.id, column]);
        columns[column].push({ key, height: PASS_HEIGHT, previous: [last] });
        const path = JSON.stringify([link.feature, business.id]);
        passes.set(path, [...passes.get(path) ?? [], key]);
        last = key;
      }
      return last;
    });
    columns[rank].push({ key: slotOf(business.id), height: conditions.length * CONDITION_LINE + cardHeight(business), previous, business, conditions });
  }

  const cards: MapCard[] = [];
  const centers = new Map<string, { x: number; y: number }>();
  columns.forEach((column, rank) => {
    // Slots keep the order of what they follow, so that arrows cross as little as one pass can manage.
    const wanted = new Map(column.map((slot) => [slot.key,
      slot.previous.length ? slot.previous.reduce((sum, key) => sum + centers.get(key)!.y, 0) / slot.previous.length : 0]));
    column.sort((a, b) => wanted.get(a.key)! - wanted.get(b.key)!);
    const height = column.reduce((sum, slot) => sum + slot.height + ROW_GAP, -ROW_GAP);
    const x = rank * (CARD_WIDTH + COLUMN_GAP);
    let y = -height / 2;
    for (const slot of column) {
      centers.set(slot.key, { x, y: y + slot.height / 2 });
      if (slot.business) {
        const cardTop = slot.conditions!.length * CONDITION_LINE;
        cards.push({ business: slot.business, label: names.get(slot.business.id)!, conditions: slot.conditions!, x, y, cardTop, cardHeight: slot.height - cardTop });
      }
      y += slot.height + ROW_GAP;
    }
  });

  const arrows = mapped.flatMap((business) => business.after.map((link) => ({
    from: link.feature,
    to: business.id,
    through: (passes.get(JSON.stringify([link.feature, business.id])) ?? []).map((key) => centers.get(key)!)
  })));

  const others = map.businesses.filter((business) => !business.onMap);
  const bottom = Math.max(0, ...cards.map((card) => card.y + card.cardTop + card.cardHeight), ...[...centers.values()].map((point) => point.y));
  const unlisted = { x: 0, y: bottom + 64 };
  others.forEach((business, index) => cards.push({
    business, label: names.get(business.id)!, conditions: [], x: index * (CARD_WIDTH + ROW_GAP), y: unlisted.y + 32, cardTop: 0, cardHeight: cardHeight(business)
  }));
  return { cards, arrows, ...(others.length ? { unlisted } : {}) };
}
