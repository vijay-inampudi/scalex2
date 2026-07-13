import { Button } from '@components/common/ui/Button.js';
import React from 'react';

interface Props {
  newBotPolicyUrl: string;
}

export default function NewBotPolicyButton({ newBotPolicyUrl }: Props) {
  return (
    <Button onClick={() => (window.location.href = newBotPolicyUrl)} title="New Policy">
      New Policy
    </Button>
  );
}

export const layout = {
  areaId: 'pageHeadingRight',
  sortOrder: 10
};

export const query = `
  query Query {
    newBotPolicyUrl: url(routeId: "botPolicyNew")
  }
`;
