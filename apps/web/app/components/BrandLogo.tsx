import wordmark from '../../branding/wordmark-display.webp';

type BrandLogoProps = {
  className?: string;
  onDark?: boolean;
};

export default function BrandLogo({ className = 'h-12 w-auto', onDark = false }: BrandLogoProps) {
  const colors = onDark ? 'grayscale invert contrast-125 mix-blend-screen' : 'mix-blend-darken';
  return (
    <img
      src={wordmark.src}
      alt="DrapixAI"
      width={176}
      height={59}
      className={`object-contain ${colors} ${className}`}
    />
  );
}
