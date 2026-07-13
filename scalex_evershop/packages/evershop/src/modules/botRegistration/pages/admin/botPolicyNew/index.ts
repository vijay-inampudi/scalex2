import { setPageMetaInfo } from '../../../../cms/services/pageMetaInfo.js';
import type { EvershopRequest } from '../../../../../types/request.js';
import type { EvershopResponse } from '../../../../../types/response.js';

export default (request: EvershopRequest, response: EvershopResponse, next) => {
  setPageMetaInfo(request, {
    title: 'New Bot Policy',
    description: 'Create a reusable authorization tier for bots'
  });
  next();
};
