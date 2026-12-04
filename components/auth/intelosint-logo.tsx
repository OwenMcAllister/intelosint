import Image from "next/image";

export default function IntelosintLogo() {
  return (
    <div className="flex items-center">
      <Image
        src="/intelosint.svg"
        alt="Intelosint"
        width={160}
        height={40}
        className="h-10 w-40"
      />
    </div>
  );
}
