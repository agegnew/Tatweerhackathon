'use client';

// Replaces the root layout when it fails: no providers and no app styles, so both languages are written out and the
// styles are inline (canvas #f2f2ef, ink #141517).
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" dir="ltr">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', background: '#f2f2ef', color: '#141517' }}>
        <main style={{ maxWidth: 480, margin: '15vh auto', padding: '0 24px', textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.4rem', marginBottom: 8 }}>Something went wrong in Liwa Admin</h1>
          <p lang="ar" dir="rtl" style={{ fontSize: '1.2rem', marginTop: 0 }}>
            حدث خطأ في ليوا للإدارة
          </p>
          <p style={{ color: '#5f6368' }}>Your data is safe. Try again.</p>
          <p lang="ar" dir="rtl" style={{ color: '#5f6368' }}>
            بياناتك بأمان. حاول مرة أخرى.
          </p>
          <button
            type="button"
            onClick={retry}
            style={{ minHeight: 48, padding: '0 24px', borderRadius: 999, border: 0, background: '#141517', color: '#fff', fontSize: '1rem', cursor: 'pointer' }}
          >
            Try again · حاول مرة أخرى
          </button>
        </main>
      </body>
    </html>
  );
}
