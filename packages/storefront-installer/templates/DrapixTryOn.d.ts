import type { ReactElement } from 'react';

export default function DrapixTryOn(props: {
  productId: string | number | null | undefined;
  /** Set this to the same-origin token route when your Next.js site uses a basePath. */
  tokenPath?: string;
}): ReactElement;
