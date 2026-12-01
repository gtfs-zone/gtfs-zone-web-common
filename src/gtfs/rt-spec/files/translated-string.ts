/** TranslatedString, TranslatedImage, and the Translation and LocalizedImage they repeat. */

import type { RTMessageSpec } from '../types';

export const translatedStringSpec: RTMessageSpec = {
  name: 'TranslatedString',
  description:
    'An internationalized message containing per-language versions of a snippet of text or a URL. One of the strings from a message will be picked up. The resolution proceeds as follows: If the UI language matches the language code of a translation, the first matching translation is picked. If a default UI language (e.g., English) matches the language code of a translation, the first matching translation is picked. If some translation has an unspecified language code, that translation is picked.',
  fields: [
    {
      name: 'translation',
      type: 'Translation',
      presence: 'Required',
      cardinality: 'Many',
      description: 'At least one translation must be provided.',
    },
  ],
};

export const translationSpec: RTMessageSpec = {
  name: 'Translation',
  description: 'A localized string mapped to a language.',
  fields: [
    {
      name: 'text',
      type: 'string',
      presence: 'Required',
      cardinality: 'One',
      description: 'A UTF-8 string containing the message.',
    },
    {
      name: 'language',
      type: 'string',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'BCP-47 language code. Can be omitted if the language is unknown or if no internationalization is done at all for the feed. At most one translation is allowed to have an unspecified language tag - if there is more than one translation, the language must be provided.',
    },
  ],
};

export const translatedImageSpec: RTMessageSpec = {
  name: 'TranslatedImage',
  description:
    'An internationalized message containing per-language versions of an image. One of the images from a message will be picked up. The resolution proceeds as follows: If the UI language matches the language code of a translation, the first matching translation is picked. If a default UI language (e.g., English) matches the language code of a translation, the first matching translation is picked. If some translation has an unspecified language code, that translation is picked.',
  fields: [
    {
      name: 'localized_image',
      type: 'LocalizedImage',
      presence: 'Required',
      cardinality: 'Many',
      description: 'At least one localized image must be provided.',
    },
  ],
};

export const localizedImageSpec: RTMessageSpec = {
  name: 'LocalizedImage',
  description: 'A localized image URL mapped to a language.',
  fields: [
    {
      name: 'url',
      type: 'string',
      presence: 'Required',
      cardinality: 'One',
      description:
        'String containing an URL linking to an image. The image linked must less than 2MB. If an image changes in a significant enough way that an update is required on the consumer side, the producer must update the URL to a new one.<br><br> The URL should be a fully qualified URL that includes http:// or https://, and any special characters in the URL must be correctly escaped. See the following http://www.w3.org/Addressing/URL/4_URI_Recommentations.html for a description of how to create fully qualified URL values.',
    },
    {
      name: 'media_type',
      type: 'string',
      presence: 'Required',
      cardinality: 'One',
      description:
        'IANA media type as to specify the type of image to be displayed. The type must start with "image/"',
    },
    {
      name: 'language',
      type: 'string',
      presence: 'Conditionally Required',
      cardinality: 'One',
      description:
        'BCP-47 language code. Can be omitted if the language is unknown or if no internationalization is done at all for the feed. At most one translation is allowed to have an unspecified language tag - if there is more than one translation, the language must be provided.',
    },
  ],
};
