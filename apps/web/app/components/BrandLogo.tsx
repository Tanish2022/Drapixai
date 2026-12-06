type BrandLogoProps = {
  className?: string;
  onDark?: boolean;
};

export default function BrandLogo({ className = 'h-12 w-auto', onDark = false }: BrandLogoProps) {
  const colors = onDark ? 'grayscale invert contrast-125 mix-blend-screen' : 'mix-blend-darken';
  return (
    <img
      src="/drapixai_wordmark.webp?v=20261031-source"
      alt="DrapixAI"
      width={176}
      height={59}
      className={`object-contain ${colors} ${className}`}
    />
  );
}
