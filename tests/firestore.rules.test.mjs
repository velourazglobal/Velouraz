/**
 * Velouraz Firestore Security Rules Automated Unit Tests
 *
 * Prerequisites:
 *   1. JDK 17+ installed and available in PATH (`java -version`)
 *   2. `@firebase/rules-unit-testing` installed as devDependency
 *
 * Run via Firebase Emulator Suite:
 *   firebase emulators:exec --only firestore "npm run test:rules"
 */
import fs from "node:fs";
import assert from "node:assert/strict";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from "@firebase/rules-unit-testing";

const PROJECT_ID = "velouraz-e708a";
const RULES = fs.readFileSync("firestore.rules", "utf8");

async function main() {
  const hostPort = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
  const [host, portStr] = hostPort.split(":");
  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: RULES,
      host,
      port: Number(portStr || 8080),
    },
  });

  try {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await db.doc("products/prod-1").set({ name: "Halo Ring", price: 3200, stock: 5 });
      await db.doc("admins/adminUid").set({ email: "admin@velouraz.com", role: "admin" });
      await db.doc("superadmins/superUid").set({ email: "super@velouraz.com", role: "super_admin" });
      await db.doc("users/custA").set({ email: "custa@example.com", displayName: "Cust A" });
      await db.doc("users/custB").set({ email: "custb@example.com", displayName: "Cust B" });
      await db.doc("orders/ordA").set({
        userId: "custA",
        email: "custa@example.com",
        orderStatus: "Delivered",
        paymentStatus: "PAID",
        totalAmount: 3200,
      });
      await db.doc("orders/ordGuestA").set({
        userId: "guest",
        email: "custa@example.com",
        orderStatus: "Confirmed",
        paymentStatus: "PAID",
        totalAmount: 2500,
      });
      await db.doc("creditNotes/cnA").set({
        customerId: "custA",
        customerEmail: "custa@example.com",
        orderId: "ordA",
        totalAmount: 3200,
      });
      await db.doc("refunds/refA").set({
        customerId: "custA",
        customerEmail: "custa@example.com",
        orderId: "ordA",
        refundAmount: 3200,
        status: "Successful",
      });
      await db.doc("otpSessions/sess1").set({ email: "custa@example.com", otpHash: "abc" });
      await db.doc("replacementRequests/repA").set({
        customerId: "custA",
        customerEmail: "custa@example.com",
        orderId: "ordA",
        status: "REQUESTED",
        admin: { reviewedBy: null, inspectionStatus: null },
      });
    });

    const anonDb = testEnv.unauthenticatedContext().firestore();
    const custADb = testEnv.authenticatedContext("custA", { email: "custa@example.com" }).firestore();
    const custBDb = testEnv.authenticatedContext("custB", { email: "custb@example.com" }).firestore();
    const adminDb = testEnv.authenticatedContext("adminUid", { email: "admin@velouraz.com" }).firestore();
    const superDb = testEnv.authenticatedContext("superUid", { email: "super@velouraz.com" }).firestore();

    // 1. Anonymous user access
    await assertSucceeds(anonDb.doc("products/prod-1").get());
    await assertFails(anonDb.doc("products/prod-1").set({ name: "Hack", price: 1 }));
    await assertFails(anonDb.doc("orders/ordA").get());
    await assertFails(anonDb.doc("creditNotes/cnA").get());
    await assertFails(anonDb.doc("refunds/refA").get());
    await assertFails(anonDb.doc("users/custA").get());
    await assertFails(anonDb.doc("otpSessions/sess1").get());

    // 2. Customer ownership reads
    await assertSucceeds(custADb.doc("orders/ordA").get());
    await assertSucceeds(custADb.doc("creditNotes/cnA").get());
    await assertSucceeds(custADb.doc("refunds/refA").get());
    await assertSucceeds(custADb.doc("users/custA").get());
    await assertSucceeds(custADb.doc("replacementRequests/repA").get());

    // 3. Cross-customer access blocked
    await assertFails(custBDb.doc("orders/ordA").get());
    await assertFails(custBDb.doc("orders/ordA").update({ userId: "custB" }));
    await assertFails(custBDb.doc("creditNotes/cnA").get());
    await assertFails(custBDb.doc("refunds/refA").get());
    await assertFails(custBDb.doc("replacementRequests/repA").get());
    await assertFails(custBDb.doc("users/custA").get());

    // 4. Order status & financial field manipulation blocked for customer
    await assertFails(custADb.doc("orders/ordA").update({ orderStatus: "Cancelled" }));
    await assertFails(custADb.doc("orders/ordA").update({ paymentStatus: "PAID" }));
    await assertFails(custADb.doc("orders/ordA").update({ totalAmount: 1 }));
    await assertFails(custADb.doc("orders/ordA").update({ inventoryRestored: true }));
    await assertFails(
      custADb.doc("orders/ordHack").set({
        userId: "custA",
        email: "custa@example.com",
        paymentStatus: "PAID",
        orderStatus: "CONFIRMED",
      })
    );
    // Legitimate guest-order sync attaching own userId is allowed
    await assertSucceeds(custADb.doc("orders/ordGuestA").update({ userId: "custA", updatedAt: "now" }));

    // 5. Refunds & Credit Notes immutable to customers
    await assertFails(custADb.doc("creditNotes/cnHack").set({ customerId: "custA", totalAmount: 9999 }));
    await assertFails(custADb.doc("creditNotes/cnA").update({ totalAmount: 9999 }));
    await assertFails(custADb.doc("refunds/refHack").set({ customerId: "custA", refundAmount: 9999 }));
    await assertFails(custADb.doc("refunds/refA").update({ status: "Successful" }));

    // 6. OTP sessions strictly server-only (blocked even for Admin & SuperAdmin clients)
    await assertFails(custADb.doc("otpSessions/sess1").get());
    await assertFails(adminDb.doc("otpSessions/sess1").get());
    await assertFails(superDb.doc("otpSessions/sess1").set({ email: "x@y.com" }));

    // 7. Replacement request ownership & privilege boundaries
    await assertFails(
      custADb.doc("replacementRequests/repCheat").set({
        customerId: "custA",
        status: "APPROVED",
        admin: { reviewedBy: "fake", inspectionStatus: "PASSED" },
      })
    );
    await assertSucceeds(
      custADb.doc("replacementRequests/repLegit").set({
        customerId: "custA",
        status: "REQUESTED",
        admin: { reviewedBy: null, inspectionStatus: null },
      })
    );
    await assertFails(custADb.doc("replacementRequests/repA").update({ status: "APPROVED" }));

    // 8. User role escalation blocked
    await assertFails(custADb.doc("users/custA").update({ role: "admin" }));
    await assertFails(custADb.doc("users/custA").update({ isAdmin: true }));
    await assertFails(custADb.doc("users/custA").update({ isSuperAdmin: true }));
    await assertFails(
      testEnv.authenticatedContext("newUser").firestore().doc("users/newUser").set({
        email: "new@example.com",
        role: "admin",
        isSuperAdmin: true,
      })
    );

    // 9. Admin vs SuperAdmin authorization
    await assertSucceeds(adminDb.doc("orders/ordA").update({ orderStatus: "Returned" }));
    await assertSucceeds(adminDb.doc("creditNotes/cnA").update({ notes: "Audited" }));
    await assertSucceeds(adminDb.doc("refunds/refA").update({ status: "Successful" }));
    await assertFails(adminDb.doc("admins/another").set({ role: "admin" }));
    await assertFails(adminDb.doc("superadmins/another").set({ role: "super_admin" }));
    await assertSucceeds(superDb.doc("admins/another").set({ role: "admin" }));

    console.log("ALL FIRESTORE SECURITY RULES EMULATOR ASSERTIONS PASSED!");
    assert.ok(true);
  } finally {
    await testEnv.cleanup();
  }
}

main().catch((err) => {
  console.error("Firestore Rules Test Failed:", err);
  process.exit(1);
});
