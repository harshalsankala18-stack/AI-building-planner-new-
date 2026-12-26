import { localFurnitureSize, type CanonicalFurnitureItem } from '@ai-floor-planner/core';

export interface FurniturePen {
  rect(x: number, y: number, width: number, height: number): void;
  line(x: number, y: number, endX: number, endY: number): void;
  circle(x: number, y: number, radius: number): void;
}

/** Plan symbols in millimetres relative to the fixture centre, before rotation. */
export function drawFurnitureSymbol(
  item: CanonicalFurnitureItem,
  pen: FurniturePen,
) {
  const {width:w,depth:h} = localFurnitureSize(item),
    hw = w / 2,
    hh = h / 2;
  switch (item.type) {
    case 'bed':
      pen.rect(-hw, -hh, w, h);
      pen.rect(-hw, -hh, w, Math.min(70,h)); // Headboard flush against anchor wall
      pen.rect(-hw + 80, -hh + 80, Math.min(600, w * 0.38), 350); // Pillow 1
      pen.rect(
        hw - Math.min(600, w * 0.38) - 80,
        -hh + 80,
        Math.min(600, w * 0.38),
        350,
      ); // Pillow 2
      break;

    case 'l_sofa':
    case 'sectional_sofa':
      pen.rect(-hw, -hh, w, h);
      pen.line(-hw, -hh + 200, hw, -hh + 200);
      pen.line(
        -hw + Math.min(900, w * 0.4),
        -hh + 200,
        -hw + Math.min(900, w * 0.4),
        hh,
      );
      break;

    case 'sofa':
      pen.rect(-hw, -hh, w, h);
      pen.line(-hw, -hh + 180, hw, -hh + 180);
      pen.line(-hw + 140, -hh, -hw + 140, hh);
      pen.line(hw - 140, -hh, hw - 140, hh);
      break;

    case 'coffee_table':
      pen.rect(-hw, -hh, w, h);
      pen.rect(
        -hw + 60,
        -hh + 60,
        Math.max(20, w - 120),
        Math.max(20, h - 120),
      );
      break;

    case 'tv_console':
      pen.rect(-hw, -hh, w, h);
      pen.line(-hw + w * 0.15, 0, hw - w * 0.15, 0);
      break;

    case 'table':
    case 'conference_table':
      pen.rect(-hw, -hh, w, h);
      if (w >= 1000) {
        pen.rect(-hw + w * 0.15, -hh - 340, 380, 320);
        pen.rect(-hw + w * 0.6, -hh - 340, 380, 320);
        pen.rect(-hw + w * 0.15, hh + 20, 380, 320);
        pen.rect(-hw + w * 0.6, hh + 20, 380, 320);
      }
      break;

    case 'round_table':
      pen.circle(0, 0, Math.min(w, h) / 2);
      pen.circle(0, 0, Math.min(w, h) * 0.35);
      break;

    case 'chair':
    case 'office_chair':
      pen.rect(-hw, -hh, w, h);
      pen.line(-hw, -hh + h * 0.25, hw, -hh + h * 0.25);
      break;

    case 'wardrobe':
      pen.rect(-hw, -hh, w, h);
      pen.line(0, -hh, 0, hh);
      pen.line(-hw, -hh, hw, hh);
      break;

    case 'desk':
    case 'executive_desk':
      pen.rect(-hw, -hh, w, h);
      pen.rect(-hw + w * 0.3, -hh + h * 0.1, w * 0.4, h * 0.25);
      pen.rect(-hw + w * 0.3, hh + 30, w * 0.4, 340);
      break;

    case 'counter':
      pen.rect(-hw, -hh, w, h);
      pen.line(-hw, -hh + 70, hw, -hh + 70);
      break;

    case 'stove':
    case 'oven':
      pen.rect(-hw, -hh, w, h);
      pen.circle(-hw + w * 0.3, -hh + h * 0.3, Math.min(w, h) * 0.16);
      pen.circle(-hw + w * 0.7, -hh + h * 0.3, Math.min(w, h) * 0.16);
      pen.circle(-hw + w * 0.3, -hh + h * 0.7, Math.min(w, h) * 0.16);
      pen.circle(-hw + w * 0.7, -hh + h * 0.7, Math.min(w, h) * 0.16);
      break;

    case 'sink':
      pen.rect(-hw, -hh, w, h);
      pen.rect(-hw + w * 0.1, -hh + h * 0.1, w * 0.8, h * 0.8);
      pen.circle(0, 0, Math.min(w, h) * 0.08);
      break;

    case 'toilet':
      pen.rect(-hw, -hh, w, Math.min(220, h * 0.35)); // Tank
      pen.circle(0, -hh + h * 0.65, Math.min(w * 0.45, (h - 220) * 0.48)); // Bowl
      break;

    case 'shower':
      pen.rect(-hw, -hh, w, h);
      pen.line(-hw, -hh, hw, hh);
      pen.line(-hw, hh, hw, -hh);
      pen.circle(0, 0, 50);
      break;

    case 'bathtub':
      pen.rect(-hw, -hh, w, h);
      pen.rect(
        -hw + 80,
        -hh + 80,
        Math.max(20, w - 160),
        Math.max(20, h - 160),
      );
      pen.circle(-hw + w * 0.2, 0, 45);
      break;

    case 'car':
      pen.rect(-hw, -hh, w, h);
      pen.line(-hw, -hh + h * 0.22, hw, -hh + h * 0.22);
      pen.line(-hw, -hh + h * 0.78, hw, -hh + h * 0.78);
      pen.rect(-hw + w * 0.1, -hh + h * 0.28, w * 0.8, h * 0.44);
      pen.rect(-hw - 50, -hh + h * 0.12, 50, 260);
      pen.rect(hw, -hh + h * 0.12, 50, 260);
      pen.rect(-hw - 50, -hh + h * 0.68, 50, 260);
      pen.rect(hw, -hh + h * 0.68, 50, 260);
      break;

    default:
      pen.rect(-hw, -hh, w, h);
      pen.line(-hw, -hh, hw, hh);
      break;
  }
}
