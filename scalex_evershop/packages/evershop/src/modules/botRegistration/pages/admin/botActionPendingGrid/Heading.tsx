import { PageHeading } from '@components/admin/PageHeading.js';
import React from 'react';

export default function BotActionPendingGridHeading() {
  return <PageHeading heading="Bot Pending Reviews" />;
}

export const layout = {
  areaId: 'content',
  sortOrder: 10
};
