import { schema, systemPrompt, userPrompt } from './receipt-v2.ts';

export function receiptCompletion(mime: string, image: string) {
  return {
    model: 'qwen/qwen3.8-27b',
    reasoning_effort: 'none',
    temperature: 0,
    max_completion_tokens: 4000,
    response_format: { type: 'json_schema', json_schema: { name: 'receipt_extract_v2', strict: true, schema } },
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'text', text: userPrompt },
          { type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + image } },
        ],
      },
    ],
  };
}
