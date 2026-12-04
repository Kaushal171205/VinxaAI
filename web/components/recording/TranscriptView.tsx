'use client';

import React from 'react';
import { TranscriptPanel, TranscriptPanelProps } from './TranscriptPanel';

export function TranscriptView(props: TranscriptPanelProps) {
  return <TranscriptPanel {...props} variant="full" />;
}
