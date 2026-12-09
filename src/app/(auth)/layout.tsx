export default function AuthLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <main className="relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto">
      {children}
    </main>
  );
}
