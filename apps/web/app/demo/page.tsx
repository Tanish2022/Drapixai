import type { Metadata } from 'next';
import DemoClient from './DemoClient';

export const metadata: Metadata = {
  title: 'Virtual Try-On Demo',
  description: 'See how to try a shirt or blouse with a personal photo, prepare both images and check the AI preview for changes.'
};

export default function DemoPage() {
  return <DemoClient />;
}
