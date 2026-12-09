// Un agrégateur de paiement mobile (Wave, Orange Money, cartes) se branche ici.
// Règle commune : une commande n'est payée que si le worker l'a vérifiée lui-même
// auprès de l'agrégateur ; ni la page de retour ni la notification ne suffisent.

export type Checkout = { providerRef: string; url: string };

export type Verification = {
  status: "paid" | "pending" | "failed";
  amountXof: number | null;
  currency: string | null;
};

export type CheckoutInput = {
  orderId: string;
  amountXof: number;
  description: string;
  notifyUrl: string;
  returnUrl: string;
};

export interface PaymentProvider {
  readonly name: string;
  createCheckout(input: CheckoutInput): Promise<Checkout>;
  verify(orderId: string): Promise<Verification>;
}

export class PaymentError extends Error {}
