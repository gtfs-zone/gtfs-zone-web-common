/** The Feed info page: feed_info.txt's fields as properties. */

import type { RenderContext } from './entity-render';
import { escHtml, externalLink, propList } from './entity-render';
import {
  fileNameLink,
  gtfsField,
  optionalFieldRow,
  renderRawFields,
} from './field';
import { formatServiceDate } from './feed-time';
import type { TreeLocation } from './tree-location';
import type { TreePage } from './tree-page';
import { t } from '../i18n/messages';

const field = (name: string) => gtfsField('feed_info.txt', name);

export function feedInfoPage(ctx: RenderContext<TreeLocation>): TreePage {
  const info = ctx.session.scheduledFeed?.feedInfo[0];
  const label = t('crumb.feedInfo');
  if (!info) {
    return {
      eyebrow: label,
      title: label,
      sections: [
        {
          body: `<p class="text-sm opacity-60">${t('schedule.noFeedInfo', { file: fileNameLink('feed_info.txt') })}</p>`,
        },
      ],
    };
  }
  const raw = info.raw;
  const date = (value: string | undefined) =>
    value ? escHtml(formatServiceDate(value)) : '';
  return {
    eyebrow: label,
    title: info.publisher_name || label,
    sections: [
      {
        body: propList([
          optionalFieldRow(
            field('feed_publisher_name'),
            escHtml(info.publisher_name)
          ),
          optionalFieldRow(
            field('feed_publisher_url'),
            externalLink(info.publisher_url)
          ),
          optionalFieldRow(field('feed_lang'), escHtml(info.lang)),
          optionalFieldRow(
            field('default_lang'),
            escHtml(raw.default_lang ?? '')
          ),
          optionalFieldRow(field('feed_start_date'), date(raw.feed_start_date)),
          optionalFieldRow(field('feed_end_date'), date(raw.feed_end_date)),
          optionalFieldRow(field('feed_version'), escHtml(info.version)),
          optionalFieldRow(
            field('feed_contact_email'),
            raw.feed_contact_email
              ? externalLink(
                  `mailto:${raw.feed_contact_email}`,
                  raw.feed_contact_email
                )
              : ''
          ),
          optionalFieldRow(
            field('feed_contact_url'),
            externalLink(raw.feed_contact_url)
          ),
        ]),
      },
      { body: renderRawFields('feed_info.txt', raw) },
    ],
  };
}
