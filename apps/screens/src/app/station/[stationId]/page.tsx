'use client';

import { useParams } from 'next/navigation';
import { StationScreen } from '@/components/station-screen';

export default function StationPage() {
  const params = useParams<{ stationId: string }>();
  return <StationScreen stationId={params.stationId} />;
}
