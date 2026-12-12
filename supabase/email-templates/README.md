# Szablony e-mail Supabase Auth (FaceLab)

Cztery jasne szablony bez obrazów zewnętrznych (klienci poczty je blokują). Wklejenie krok po kroku: `docs/cloud-setup.md`, sekcja „Maile z FaceLab”.

| Plik | Szablon w Supabase | Temat |
| --- | --- | --- |
| `confirm-signup.html` | Confirm sign up | `Confirm your FaceLab account` |
| `reset-password.html` | Reset password | `Reset your FaceLab password` |
| `magic-link.html` | Magic link | `Your FaceLab sign-in link` |
| `change-email.html` | Change email address | `Confirm your new FaceLab e-mail` |

Zmienne Supabase użyte w plikach: `{{ .ConfirmationURL }}`, `{{ .SiteURL }}`, `{{ .NewEmail }}` (tylko `change-email`).
