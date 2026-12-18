import {
  Armchair,
  Car,
  CupSoda,
  Droplets,
  EyeOff,
  FileText,
  Flame,
  Grid3x3,
  HelpCircle,
  Layers,
  MapPin,
  Package,
  Recycle,
  Route,
  Shapes,
  ShieldPlus,
  SquareDashed,
  Trash2,
  Trees,
  Utensils,
  Waves,
  Wine,
} from 'lucide-react';
import {
  CATEGORY_META,
  type LitterCategory,
  type MicroSpotType,
} from '../types/litter';

export function CategoryIcon({
  category,
  className = 'w-4 h-4',
}: {
  category: LitterCategory;
  className?: string;
}) {
  switch (category) {
    case 'pet_bottle':
      return <CupSoda className={className} aria-hidden="true" />;
    case 'plastic':
      return <Recycle className={className} aria-hidden="true" />;
    case 'plastic_fragment':
      return <Shapes className={className} aria-hidden="true" />;
    case 'tobacco':
      return <Flame className={className} aria-hidden="true" />;
    case 'paper':
      return <FileText className={className} aria-hidden="true" />;
    case 'metal':
      return <Package className={className} aria-hidden="true" />;
    case 'food':
      return <Utensils className={className} aria-hidden="true" />;
    case 'glass':
      return <Wine className={className} aria-hidden="true" />;
    case 'sanitary':
      return <ShieldPlus className={className} aria-hidden="true" />;
    case 'other':
      return <Layers className={className} aria-hidden="true" />;
    case 'unknown':
    default:
      return <HelpCircle className={className} aria-hidden="true" />;
  }
}

export function MicroSpotIcon({
  spotType,
  className = 'w-4 h-4',
}: {
  spotType: MicroSpotType;
  className?: string;
}) {
  switch (spotType) {
    case 'drain':
      return <Waves className={className} aria-hidden="true" />;
    case 'grass':
      return <Trees className={className} aria-hidden="true" />;
    case 'roadside':
      return <Route className={className} aria-hidden="true" />;
    case 'fence':
      return <Grid3x3 className={className} aria-hidden="true" />;
    case 'dead_corner':
      return <EyeOff className={className} aria-hidden="true" />;
    case 'bench':
      return <Armchair className={className} aria-hidden="true" />;
    case 'vending_bin':
      return <Trash2 className={className} aria-hidden="true" />;
    case 'parking_stop':
      return <Car className={className} aria-hidden="true" />;
    case 'riverbank':
      return <Droplets className={className} aria-hidden="true" />;
    case 'open_ground':
      return <SquareDashed className={className} aria-hidden="true" />;
    case 'other_spot':
    default:
      return <MapPin className={className} aria-hidden="true" />;
  }
}

export function buildLeafletMarkerHtml(
  category: LitterCategory,
  clusterCount?: number,
  isSelected?: boolean,
): string {
  const meta = CATEGORY_META[category] ?? CATEGORY_META.other;
  const ringStyle = isSelected
    ? 'box-shadow:0 0 0 3px #0F766E,0 3px 10px rgba(15,23,42,0.32);'
    : 'box-shadow:0 2px 8px rgba(15,23,42,0.28);';
  if (clusterCount && clusterCount > 1) {
    return `<div style="width:36px;height:36px;border-radius:9999px;background:${meta.color};color:#fff;border:2.5px solid #fff;${ringStyle}display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;font-variant-numeric:tabular-nums;">${clusterCount}</div>`;
  }
  return `<div style="width:28px;height:28px;border-radius:9999px;background:${meta.color};color:#fff;border:2.5px solid #fff;${ringStyle}display:flex;align-items:center;justify-content:center;font-weight:700;font-size:11px;">${meta.symbol}</div>`;
}
