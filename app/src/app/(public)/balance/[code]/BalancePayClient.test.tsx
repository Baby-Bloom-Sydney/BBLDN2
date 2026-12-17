/**
 * The family's payment page, drawn (plan 07 row `BalancePayClient.tsx`, §5d wording D; ledger B07 07c C6). Stripe.js
 * and react-stripe-js are mocked. It shows the heading, the amount and the final-bill line; the saved card's button
 * when there is one, then "Or use another card or Apple Pay", the Payment Element and Pay. While paying: "Processing
 * your payment…" and every button locked (a double tap is one request). Then:
 *  - saved card → `payWithSavedCard(code)` → done → the done page; `requires_action` → `handleNextAction` with the
 *    secret it already holds → done or the failed line; declined or try_again → the failed line; invalid → the line,
 *    and the server page is read again;
 *  - another card → `confirmPayment({ elements, redirect: "if_required", confirmParams: { return_url } })` → done, or
 *    the failed line (a form the family hasn't finished is not a failure).
 * The client secret is never drawn.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  payWithSavedCard: vi.fn(),
  loadStripe: vi.fn(),
  handleNextAction: vi.fn(),
  confirmPayment: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  stripeReady: true,
  fieldsLoad: true,
  fieldsReady: null as (() => void) | null,
  elementsOptions: [] as unknown[],
  elementsStripe: [] as unknown[],
}));
const ELEMENTS = { tag: "elements" };
vi.mock("./actions", () => ({ payWithSavedCard: h.payWithSavedCard }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push, refresh: h.refresh }) }));
vi.mock("@stripe/stripe-js", () => ({ loadStripe: h.loadStripe }));
vi.mock("@stripe/react-stripe-js", async () => {
  const { useEffect } = await import("react");
  return {
    Elements: ({ stripe, options, children }: { stripe: unknown; options: unknown; children: React.ReactNode }) => {
      h.elementsStripe.push(stripe);
      h.elementsOptions.push(options);
      return <>{children}</>;
    },
    // The card fields tell the page they are drawn (Stripe's `onReady`): at once, or when the test says.
    PaymentElement: ({ onReady }: { onReady?: () => void }) => {
      h.fieldsReady = onReady ?? null;
      useEffect(() => {
        if (h.fieldsLoad) onReady?.();
      }, [onReady]);
      return <div data-testid="payment-element" />;
    },
    useStripe: () => (h.stripeReady ? { handleNextAction: h.handleNextAction, confirmPayment: h.confirmPayment } : null),
    useElements: () => (h.stripeReady ? ELEMENTS : null),
  };
});

import { PAY_COPY } from "@/lib/payments/balance/page-copy";
import { BalancePayClient, type BalancePayClientProps } from "./BalancePayClient";

const CODE = "Bc0_-".repeat(8) + "xyz";
const KEY = "pk_test_abc123";
const SECRET = "pi_test_secret_value_never_drawn";
const PROPS: BalancePayClientProps = {
  code: CODE,
  publishableKey: KEY,
  clientSecret: SECRET,
  amount: "£790.00",
  payLabel: "Pay £790.00",
  savedCardLabel: "Pay £790.00 with Visa ending 4242",
  finalBill: "Your final bill after Sophie's first week.",
};
const DONE = `/balance/${CODE}/done`;
const STRIPE_PROMISE = Promise.resolve({ tag: "stripe" });

const draw = (over: Partial<BalancePayClientProps> = {}) => render(<BalancePayClient {...PROPS} {...over} />);
const savedButton = () => screen.getByRole("button", { name: PROPS.savedCardLabel! });
const newButton = () => screen.getByRole("button", { name: PROPS.payLabel });
const failedLine = () => screen.queryByRole("alert");

/** A promise the test settles by hand, to see the page while a call is in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  h.payWithSavedCard.mockReset();
  h.loadStripe.mockReset().mockReturnValue(STRIPE_PROMISE);
  h.handleNextAction.mockReset();
  h.confirmPayment.mockReset();
  h.push.mockReset();
  h.refresh.mockReset();
  h.stripeReady = true;
  h.fieldsLoad = true;
  h.fieldsReady = null;
  h.elementsOptions = [];
  h.elementsStripe = [];
});

describe("BalancePayClient — what it shows", () => {
  it("the heading, the amount, the final-bill line, the saved card's button, the other-card line, the form and Pay", () => {
    draw();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(PAY_COPY.heading);
    expect(screen.getByTestId("balance-amount")).toHaveTextContent("£790.00");
    expect(screen.getByText(PROPS.finalBill!)).toBeInTheDocument();
    expect(savedButton()).toBeEnabled();
    expect(screen.getByText(PAY_COPY.orAnother)).toBeInTheDocument();
    expect(screen.getByTestId("payment-element")).toBeInTheDocument();
    expect(newButton()).toBeEnabled();
    expect(failedLine()).toBeNull();
  });

  it("no saved card: no saved button and no other-card line; no nanny name: no final-bill line", () => {
    draw({ savedCardLabel: null, finalBill: null });
    expect(screen.queryByRole("button", { name: /ending/ })).toBeNull();
    expect(screen.queryByText(PAY_COPY.orAnother)).toBeNull();
    expect(screen.queryByText(/first week/)).toBeNull();
    expect(newButton()).toBeEnabled();
  });

  it("loads Stripe.js once with the key, and gives Elements the secret, never drawing it", async () => {
    const { container, rerender } = draw();
    rerender(<BalancePayClient {...PROPS} />);
    expect(h.loadStripe).toHaveBeenCalledTimes(1);
    expect(h.loadStripe).toHaveBeenCalledWith(KEY);
    expect(new Set(h.elementsStripe).size).toBe(1);
    await expect(h.elementsStripe[0]).resolves.toEqual({ tag: "stripe" });
    expect(h.elementsOptions[0]).toMatchObject({ clientSecret: SECRET });
    expect(container.innerHTML).not.toContain(SECRET);
    expect(container.innerHTML).not.toContain(KEY);
  });

  it("Stripe.js not ready: both buttons locked, and a press does nothing", async () => {
    h.stripeReady = false;
    draw();
    expect(savedButton()).toBeDisabled();
    expect(newButton()).toBeDisabled();
    expect(h.payWithSavedCard).not.toHaveBeenCalled();
  });

  it.each([
    ["fails to load (a blocker, offline)", () => Promise.reject(new Error("blocked"))],
    ["loads nothing", () => Promise.resolve(null)],
  ])("Stripe.js %s → 'Payment is not available right now.', both buttons locked", async (_why, load) => {
    h.loadStripe.mockImplementation(load);
    h.stripeReady = false;
    draw();
    expect(await screen.findByRole("alert")).toHaveTextContent(PAY_COPY.unavailable);
    expect(savedButton()).toBeDisabled();
    expect(newButton()).toBeDisabled();
  });

  it("the card fields not drawn yet: Pay locked, the saved card's button works; drawn → Pay", async () => {
    h.fieldsLoad = false;
    draw();
    expect(newButton()).toBeDisabled();
    expect(savedButton()).toBeEnabled();
    await act(async () => h.fieldsReady?.());
    expect(newButton()).toBeEnabled();
  });

  it("each button wraps a long label inside itself (no fixed height, not one line)", () => {
    draw();
    for (const button of [savedButton(), newButton()]) {
      const classes = button.className.split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining(["whitespace-normal", "h-auto"]));
      expect(classes).not.toContain("whitespace-nowrap");
      expect(classes).not.toContain("h-11");
    }
  });
});

describe("BalancePayClient — the saved card", () => {
  it("one press while in flight: the processing line, every button locked, one request; done → the done page", async () => {
    const reply = deferred<unknown>();
    h.payWithSavedCard.mockReturnValue(reply.promise);
    draw();
    await userEvent.click(savedButton());
    await userEvent.click(savedButton());
    expect(h.payWithSavedCard).toHaveBeenCalledTimes(1);
    expect(h.payWithSavedCard).toHaveBeenCalledWith(CODE);
    expect(screen.getByRole("status")).toHaveTextContent(PAY_COPY.processing);
    expect(savedButton()).toBeDisabled();
    expect(newButton()).toBeDisabled();
    await act(async () => reply.resolve({ ok: true, kind: "done" }));
    expect(h.push).toHaveBeenCalledWith(DONE);
    expect(failedLine()).toBeNull();
  });

  it.each(["succeeded", "processing"])("requires_action → handleNextAction with the secret → %s → the done page", async (status) => {
    h.payWithSavedCard.mockResolvedValue({ ok: true, kind: "requires_action" });
    h.handleNextAction.mockResolvedValue({ paymentIntent: { status } });
    draw();
    await userEvent.click(savedButton());
    await waitFor(() => expect(h.push).toHaveBeenCalledWith(DONE));
    expect(h.handleNextAction).toHaveBeenCalledWith({ clientSecret: SECRET });
  });

  it.each([
    ["an error", { error: { type: "card_error", code: "authentication_failure" } }],
    ["a payment method needed again", { paymentIntent: { status: "requires_payment_method" } }],
  ])("requires_action → the bank's check gives %s → the failed line, buttons back", async (_label, outcome) => {
    h.payWithSavedCard.mockResolvedValue({ ok: true, kind: "requires_action" });
    h.handleNextAction.mockResolvedValue(outcome);
    draw();
    await userEvent.click(savedButton());
    await waitFor(() => expect(failedLine()).toHaveTextContent(PAY_COPY.failed));
    expect(h.push).not.toHaveBeenCalled();
    expect(savedButton()).toBeEnabled();
    expect(screen.getByRole("status")).not.toHaveTextContent(PAY_COPY.processing);
  });

  it("a bank check that throws → the failed line", async () => {
    h.payWithSavedCard.mockResolvedValue({ ok: true, kind: "requires_action" });
    h.handleNextAction.mockRejectedValue(new Error("network"));
    draw();
    await userEvent.click(savedButton());
    await waitFor(() => expect(failedLine()).toHaveTextContent(PAY_COPY.failed));
  });

  it.each(["declined", "try_again"])("%s → the failed line, and the page is not read again", async (error) => {
    h.payWithSavedCard.mockResolvedValue({ ok: false, error });
    draw();
    await userEvent.click(savedButton());
    await waitFor(() => expect(failedLine()).toHaveTextContent(PAY_COPY.failed));
    expect(h.refresh).not.toHaveBeenCalled();
    expect(savedButton()).toBeEnabled();
  });

  it.each(["invalid", "balance_disabled"])("%s → the failed line, and the server page is read again", async (error) => {
    h.payWithSavedCard.mockResolvedValue({ ok: false, error });
    draw();
    await userEvent.click(savedButton());
    await waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1));
    expect(failedLine()).toHaveTextContent(PAY_COPY.failed);
  });

  it("two presses before the page redraws are one request (the in-flight guard, not only the locked button)", () => {
    h.payWithSavedCard.mockReturnValue(new Promise(() => undefined));
    draw();
    const button = savedButton();
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(h.payWithSavedCard).toHaveBeenCalledTimes(1);
  });

  it("a failure takes the focus to the failed line", async () => {
    h.payWithSavedCard.mockResolvedValue({ ok: false, error: "declined" });
    draw();
    await userEvent.click(savedButton());
    await waitFor(() => expect(failedLine()).toHaveFocus());
  });

  it("Elements keeps its one options object through a press and a redraw", async () => {
    h.payWithSavedCard.mockResolvedValue({ ok: false, error: "declined" });
    const { rerender } = draw();
    await userEvent.click(savedButton());
    await waitFor(() => expect(failedLine()).not.toBeNull());
    rerender(<BalancePayClient {...PROPS} />);
    expect(new Set(h.elementsOptions).size).toBe(1);
  });

  it("an action that throws (the network) → the failed line", async () => {
    h.payWithSavedCard.mockRejectedValue(new Error("offline"));
    draw();
    await userEvent.click(savedButton());
    await waitFor(() => expect(failedLine()).toHaveTextContent(PAY_COPY.failed));
  });
});

describe("BalancePayClient — another card", () => {
  const origin = window.location.origin;

  it("Pay confirms on the same secret, if_required, returning to the done page; succeeded → the done page", async () => {
    h.confirmPayment.mockResolvedValue({ paymentIntent: { status: "succeeded" } });
    draw();
    await userEvent.click(newButton());
    await waitFor(() => expect(h.push).toHaveBeenCalledWith(DONE));
    expect(h.confirmPayment).toHaveBeenCalledTimes(1);
    expect(h.confirmPayment).toHaveBeenCalledWith({
      elements: ELEMENTS,
      redirect: "if_required",
      confirmParams: { return_url: `${origin}${DONE}` },
    });
    expect(h.payWithSavedCard).not.toHaveBeenCalled();
  });

  it("processing → the done page", async () => {
    h.confirmPayment.mockResolvedValue({ paymentIntent: { status: "processing" } });
    draw({ savedCardLabel: null });
    await userEvent.click(newButton());
    await waitFor(() => expect(h.push).toHaveBeenCalledWith(DONE));
  });

  it("a double tap while in flight is one confirm, with the processing line", async () => {
    const reply = deferred<unknown>();
    h.confirmPayment.mockReturnValue(reply.promise);
    draw();
    await userEvent.click(newButton());
    await userEvent.click(newButton());
    expect(h.confirmPayment).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent(PAY_COPY.processing);
    expect(savedButton()).toBeDisabled();
    await act(async () => reply.resolve({ paymentIntent: { status: "succeeded" } }));
    expect(h.push).toHaveBeenCalledWith(DONE);
  });

  it("two submits before the page redraws are one confirm", () => {
    h.confirmPayment.mockReturnValue(new Promise(() => undefined));
    draw();
    const form = newButton().closest("form")!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(h.confirmPayment).toHaveBeenCalledTimes(1);
  });

  it("a form not finished (validation_error) → no failed line, buttons back", async () => {
    h.confirmPayment.mockResolvedValue({ error: { type: "validation_error", message: "Your card number is incomplete." } });
    draw();
    await userEvent.click(newButton());
    await waitFor(() => expect(newButton()).toBeEnabled());
    expect(failedLine()).toBeNull();
    expect(screen.getByRole("status")).not.toHaveTextContent(PAY_COPY.processing);
  });

  it.each([
    ["a card error", { error: { type: "card_error", code: "card_declined" } }],
    ["a payment method needed again", { paymentIntent: { status: "requires_payment_method" } }],
    ["no answer", {}],
  ])("%s → the failed line", async (_label, outcome) => {
    h.confirmPayment.mockResolvedValue(outcome);
    draw();
    await userEvent.click(newButton());
    await waitFor(() => expect(failedLine()).toHaveTextContent(PAY_COPY.failed));
    expect(h.push).not.toHaveBeenCalled();
    expect(newButton()).toBeEnabled();
  });

  it("a confirm that throws → the failed line", async () => {
    h.confirmPayment.mockRejectedValue(new Error("network"));
    draw();
    await userEvent.click(newButton());
    await waitFor(() => expect(failedLine()).toHaveTextContent(PAY_COPY.failed));
  });

  it("a new press clears the last failed line", async () => {
    h.confirmPayment.mockResolvedValueOnce({ error: { type: "card_error" } });
    const reply = deferred<unknown>();
    h.confirmPayment.mockReturnValueOnce(reply.promise);
    draw();
    await userEvent.click(newButton());
    await waitFor(() => expect(failedLine()).not.toBeNull());
    await userEvent.click(newButton());
    expect(failedLine()).toBeNull();
    await act(async () => reply.resolve({ paymentIntent: { status: "succeeded" } }));
  });
});

describe("BalancePayClient — back from the browser's cache", () => {
  it("a page restored mid-payment gets its buttons back", async () => {
    h.payWithSavedCard.mockReturnValue(new Promise(() => undefined));
    draw();
    await userEvent.click(savedButton());
    expect(savedButton()).toBeDisabled();
    await act(async () => {
      const event = new Event("pageshow") as PageTransitionEvent;
      Object.defineProperty(event, "persisted", { value: true });
      window.dispatchEvent(event);
    });
    expect(savedButton()).toBeEnabled();
    expect(screen.getByRole("status")).not.toHaveTextContent(PAY_COPY.processing);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await userEvent.click(savedButton());
    expect(h.payWithSavedCard).toHaveBeenCalledTimes(2);
  });
});
