/**
 * Loads a part of the app that comes only when needed (the audio engine,
 * the notation). A dropped connection or a server hiccup fails the
 * download once in a while, so it tries again twice before giving up.
 */
export async function retryImport<T>(load: () => Promise<T>, tries = 3, waitMs = 700): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await load();
    } catch (error) {
      if (attempt >= tries) throw error;
      await new Promise((resolve) => setTimeout(resolve, waitMs * attempt));
    }
  }
}
