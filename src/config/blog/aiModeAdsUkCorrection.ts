import type { BlogPostRecord } from './types';
import { formatBritishDate } from '@/lib/hml/blogDates';

export const AI_MODE_ADS_UK_SLUG = 'google-ai-mode-ads-australia-canada-singapore-uk';

/**
 * Visible "Updated" date and schema dateModified / lastReviewed for the
 * AI Mode UK correction on /blog/google-ai-mode-ads-australia-canada-singapore-uk.
 *
 * Preview value: 30 November 2026, as proposed in Jim's 29 Nov 2026 correction
 * draft (section 3 and 4.13). Change this one constant to the actual publish
 * day before the production deploy.
 */
export const AI_MODE_ADS_UK_CORRECTION_DATE = '2026-11-30';

const UPDATE_NOTE_AFTER_DATE =
  'Adthena, a third-party tracker, reported seeing UK AI Mode ads on 2 November 2026. Google has not officially confirmed UK availability. Its 28 October 2026 post still lists the UK as planned for Q4 2026. Its Ads Help country list still omits the UK. We opened both Google sources on 29 November 2026.';

export function aiModeAdsUkUpdatedNote(
  dateIso: string = AI_MODE_ADS_UK_CORRECTION_DATE,
): string {
  return `Updated ${formatBritishDate(dateIso, 'long')}: ${UPDATE_NOTE_AFTER_DATE}`;
}

export function applyAiModeAdsUkCorrection(post: BlogPostRecord): BlogPostRecord {
  if (post.slug !== AI_MODE_ADS_UK_SLUG) return post;
  return { ...post, updated: AI_MODE_ADS_UK_CORRECTION_DATE };
}
