import Link from "next/link";
import { OperatorTermsContent } from "@/components/operator/operator-terms-content";

export default function OperatorTermsPage() {
  return <div className="mx-auto max-w-3xl space-y-6 p-6 md:p-8 text-navy-700">
    <Link href="/operator/listings" className="font-semibold text-gold-700">Back to your listings</Link>
    <h1 className="text-3xl font-bold">Operator terms</h1>
    <OperatorTermsContent />
  </div>;
}
