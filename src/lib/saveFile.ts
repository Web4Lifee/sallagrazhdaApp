import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/** Phone app: writes the CSV to the cache and opens the share sheet (Save to Files, Mail, WhatsApp…). */
export async function saveCsvFile(fileName: string, content: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Ky telefon nuk lejon ndarjen e skedarëve.');
  const file = new File(Paths.cache, fileName);
  file.create({ overwrite: true });
  await file.write(content);
  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/csv',
    UTI: 'public.comma-separated-values-text',
    dialogTitle: fileName,
  });
}
