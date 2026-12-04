export default function AuthMessage({ id, children }: { id?: string; children: string }) {
  return (
    <p
      id={id}
      role="alert"
      className="mt-2 font-mono text-xs leading-relaxed text-[#ff8298]"
    >
      {children}
    </p>
  );
}
