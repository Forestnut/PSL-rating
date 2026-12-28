import * as React from "react";
import { Capture16Studio } from "@/components/capture16/Capture16Studio";
import { pickLocale, useLocale } from "@/lib/i18n";

export default function Capture16PreviewPage() {
  const locale = useLocale();

  React.useEffect(() => {
    const previous = document.title;
    document.title = pickLocale(locale, {
      en: "3D Face ID Scanner (Beta) | FaceLab",
      pl: "Skaner 3D Face ID (Beta) | FaceLab",
    });
    return () => {
      document.title = previous;
    };
  }, [locale]);

  return <Capture16Studio />;
}
