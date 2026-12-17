import Link from 'next/link';
import { trialDetailsUrl } from '@/app/lib/trial-offer';
import BrandLogo from './BrandLogo';

type MarketingNavProps = {
  active?: 'demo' | 'pricing' | 'developers' | 'help';
};

const links = [
  { href: '/demo', label: 'Demo', id: 'demo' },
  { href: '/pricing', label: 'Pricing', id: 'pricing' },
  { href: '/docs', label: 'Developers', id: 'developers' },
  { href: '/help', label: 'Help', id: 'help' },
] as const;

export default function MarketingNav({ active }: MarketingNavProps) {
  return (
    <header className="border-b border-black/10 bg-[#fbfcf9]">
      <div className="mx-auto flex min-h-20 max-w-[1440px] flex-wrap items-center justify-between gap-x-2 gap-y-4 px-4 py-3 text-base sm:px-8 md:text-sm lg:gap-4 lg:px-12">
        <Link href="/" className="flex items-center" aria-label="DrapixAI home">
          <BrandLogo />
        </Link>

        <nav className="order-3 flex w-full flex-wrap items-center justify-between border-t border-black/10 pt-3 md:order-none md:w-auto md:gap-4 md:border-0 md:pt-0 lg:gap-7" aria-label="Primary navigation">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={active === link.id ? 'page' : undefined}
              className={`inline-flex min-h-11 items-center px-1 font-medium ${active === link.id ? 'text-[#172019]' : 'text-[#5a665d] hover:text-[#172019]'}`}
            >
              {link.label}
            </Link>
          ))}
          <Link href="/auth/login" className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-[#183f32] sm:hidden">Sign in</Link>
        </nav>

        <div className="flex items-center gap-2">
          <Link href="/auth/login" className="hidden px-3 py-2 font-semibold text-[#344038] sm:inline-flex">Sign in</Link>
          <Link href={trialDetailsUrl} className="inline-flex h-11 items-center bg-[#183f32] px-3 font-semibold text-white hover:bg-[#245a48] sm:px-4">View trial details</Link>
        </div>
      </div>
    </header>
  );
}
