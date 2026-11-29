import React from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { SF } from '../../constants/shopfront';

/**
 * Category pictograms, drawn in one stroke family (round caps and joins) on a
 * 40×40 grid. They stand in for product photos, which many sellers never
 * upload; the pack size carries the rest of a tile.
 */
export type PictogramName = 'sack' | 'grain' | 'bowl' | 'oil' | 'packet' | 'cup' | 'soap' | 'spice' | 'all';

interface PictogramProps {
  name: PictogramName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}

export function Pictogram({ name, size = 32, color = SF.awning, strokeWidth = 1.8 }: PictogramProps) {
  const p = { stroke: color, strokeWidth, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  return (
    <Svg width={size} height={size} viewBox="0 0 40 40" accessible={false}>
      {name === 'sack' && (
        <>
          <Path {...p} d="M14 8c2 2 10 2 12 0l-2 5c4 3 7 8 7 13 0 6-5 8-11 8s-11-2-11-8c0-5 3-10 7-13Z" />
          <Path {...p} d="M15 13h10M15 25h10M17 29h6" />
        </>
      )}
      {name === 'grain' && (
        <>
          <Path {...p} d="M20 34V12" />
          <Path {...p} d="M20 14c-4-1-6-4-6-7 4 0 6 3 6 7Zm0 0c4-1 6-4 6-7-4 0-6 3-6 7Z" />
          <Path {...p} d="M20 22c-4-1-6-4-6-7 4 0 6 3 6 7Zm0 0c4-1 6-4 6-7-4 0-6 3-6 7Z" />
          <Path {...p} d="M20 30c-4-1-6-4-6-7 4 0 6 3 6 7Zm0 0c4-1 6-4 6-7-4 0-6 3-6 7Z" />
        </>
      )}
      {name === 'bowl' && (
        <>
          <Path {...p} d="M6 19h28c0 8-6 13-14 13S6 27 6 19Z" />
          <Path {...p} d="M11 19c1-4 5-6 9-6s8 2 9 6" />
          <Circle {...p} cx={16} cy={16} r={1.2} />
          <Circle {...p} cx={21} cy={15} r={1.2} />
          <Circle {...p} cx={25} cy={17} r={1.2} />
        </>
      )}
      {name === 'oil' && (
        <>
          <Path {...p} d="M16 5h8v5l4 5v17a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3V15l4-5Z" />
          <Path {...p} d="M12 20h16" />
          <Path {...p} d="M20 24c-2 3-2 5 0 6 2-1 2-3 0-6Z" />
        </>
      )}
      {name === 'packet' && (
        <>
          <Path {...p} d="M11 6h18l-2 4 2 4v18l-2 3H13l-2-3V14l2-4Z" />
          <Path {...p} d="M11 14h18M15 21h10M15 26h6" />
        </>
      )}
      {name === 'cup' && (
        <>
          <Path {...p} d="M8 15h20v8a10 10 0 0 1-20 0Z" />
          <Path {...p} d="M28 17h3a4 4 0 0 1 0 8h-4" />
          <Path {...p} d="M14 6c-1 2 1 3 0 5M20 6c-1 2 1 3 0 5" />
        </>
      )}
      {name === 'soap' && (
        <>
          <Rect {...p} x={7} y={16} width={26} height={15} rx={6} />
          <Circle {...p} cx={14} cy={10} r={3} />
          <Circle {...p} cx={22} cy={8} r={2} />
          <Circle {...p} cx={27} cy={12} r={2.5} />
        </>
      )}
      {name === 'spice' && (
        <>
          <Path {...p} d="M13 12h14v20a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3Z" />
          <Path {...p} d="M15 6h10v6H15Z" />
          <Circle {...p} cx={18} cy={22} r={1.2} />
          <Circle {...p} cx={22} cy={25} r={1.2} />
          <Circle {...p} cx={19} cy={28} r={1.2} />
        </>
      )}
      {name === 'all' && (
        <>
          <Rect {...p} x={8} y={8} width={10} height={10} rx={3} />
          <Rect {...p} x={22} y={8} width={10} height={10} rx={3} />
          <Rect {...p} x={8} y={22} width={10} height={10} rx={3} />
          <Rect {...p} x={22} y={22} width={10} height={10} rx={3} />
        </>
      )}
    </Svg>
  );
}

const RULES: [RegExp, PictogramName][] = [
  [/atta|wheat|flour|maida|sooji|rava|besan|poha|aval/i, 'sack'],
  [/rice|grain|millet|chawal/i, 'grain'],
  [/dal|pulse|chana|gram|moong|urad|masur|toor|peas|rajma/i, 'bowl'],
  [/oil|ghee|tel/i, 'oil'],
  [/tea|coffee|drink|beverage|juice|chai/i, 'cup'],
  [/soap|personal|care|detergent|household|clean|shampoo/i, 'soap'],
  [/spice|masala|salt|sugar|namak|cheeni/i, 'spice'],
  [/snack|biscuit|namkeen|chips|packet|noodle|chocolate/i, 'packet'],
];

/** Best pictogram for a category or product name; 'packet' when nothing matches. */
export function pictogramFor(text: string | null | undefined): PictogramName {
  const value = text ?? '';
  for (const [pattern, name] of RULES) if (pattern.test(value)) return name;
  return 'packet';
}

export default Pictogram;
