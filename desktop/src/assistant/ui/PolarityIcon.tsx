import type { ModPolarity } from '../loadoutModel.ts';

type PolarityIconProps = {
  polarity: ModPolarity;
  size?: number;
  className?: string;
  title?: string;
};

const PNG_POLARITIES: Partial<Record<ModPolarity, string>> = {
  madurai: '/reference/polarities/madurai.png',
  vazarin: '/reference/polarities/vazarin.png',
  naramon: '/reference/polarities/naramon.png',
};

export const POLARITY_LABELS: Record<ModPolarity, { zh: string; en: string }> = {
  none: { zh: '无极性', en: 'None' },
  madurai: { zh: 'Madurai (V)', en: 'Madurai (V)' },
  vazarin: { zh: 'Vazarin (D)', en: 'Vazarin (D)' },
  naramon: { zh: 'Naramon (-)', en: 'Naramon (-)' },
  zenurik: { zh: 'Zenurik (=)', en: 'Zenurik (=)' },
  unairu: { zh: 'Unairu (R)', en: 'Unairu (R)' },
  penjaga: { zh: 'Penjaga (Y)', en: 'Penjaga (Y)' },
  umbra: { zh: 'Umbra (U)', en: 'Umbra (U)' },
  aura: { zh: '光环通用', en: 'Aura' },
  universal: { zh: '全能极性', en: 'Omni' },
};

export default function PolarityIcon({
  polarity,
  size = 13,
  className = '',
  title,
}: PolarityIconProps) {
  if (polarity === 'none') return null;

  const pngSrc = PNG_POLARITIES[polarity];
  if (pngSrc) {
    return (
      <img
        src={pngSrc}
        alt={polarity}
        title={title ?? POLARITY_LABELS[polarity].en}
        width={size}
        height={size}
        className={`ordisPolarityImg ${className}`.trim()}
        draggable={false}
      />
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-label={polarity}
      className={`ordisPolaritySvg ${className}`.trim()}
    >
      {title && <title>{title}</title>}
      {polarity === 'zenurik' && (
        <path
          d="M2.5 5.2h11M2.5 8h11M2.5 10.8h11"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      )}
      {polarity === 'unairu' && (
        <path
          d="M4 13V3h4.5a3 3 0 0 1 0 6H4m4.2 0L12 13"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {polarity === 'penjaga' && (
        <path
          d="M3.2 3.2 8 8.2m4.8-5L8 8.2v5"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {polarity === 'umbra' && (
        <path
          d="M3.5 3.5v5.3a4.5 4.5 0 0 0 9 0V3.5M6.2 3.5v4.5a1.8 1.8 0 0 0 3.6 0V3.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      )}
      {polarity === 'aura' && (
        <path
          d="M8 2.2 13.5 8 8 13.8 2.5 8 8 2.2Z"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      )}
      {polarity === 'universal' && (
        <path
          d="M8 2v12M2 8h12M4 4l8 8M12 4l-8 8"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
