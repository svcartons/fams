import { useCallback, useEffect, useState } from 'react';

/** Reads text aloud in a language, or null when the device has no voice for it. Browsers load the list late. */
export function useVoice(locale: string) {
  const find = useCallback(
    () => window.speechSynthesis?.getVoices().find((v) => v.lang.replace('_', '-').startsWith(locale.slice(0, 2))) ?? null,
    [locale]
  );
  const [voice, setVoice] = useState(find);
  useEffect(() => {
    const update = () => setVoice(find());
    update();
    window.speechSynthesis?.addEventListener?.('voiceschanged', update);
    return () => {
      window.speechSynthesis?.removeEventListener?.('voiceschanged', update);
      window.speechSynthesis?.cancel();
    };
  }, [find]);
  if (!voice) return null;
  return (text: string) => {
    const words = new SpeechSynthesisUtterance(text);
    words.voice = voice;
    words.lang = voice.lang;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(words);
  };
}
