import { setPageMetaInfo } from '../../../../cms/services/pageMetaInfo.js';
import type { EvershopRequest } from '../../../../../types/request.js';
import type { EvershopResponse } from '../../../../../types/response.js';

export default (request: EvershopRequest, response: EvershopResponse, next) => {
  setPageMetaInfo(request, {
    title: 'Bot Policies',
    description: 'Manage reusable authorization tiers for registered bots'
  });
  next();
};
