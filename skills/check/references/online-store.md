# Online store checks

Use the payment provider's test mode and its published test cards. If the store only has live payment keys, mark the payment checks as unchecked.

Use these ids so a retest can compare them.

| Id | Do this | It passes when |
|---|---|---|
| `store:buy` | Buy one product with a test card | The order is confirmed, with the right total |
| `store:declined` | Pay with a card that gets declined | A clear message appears, and no paid order exists |
| `store:double-pay` | Click Pay twice quickly, or send the same payment request twice | There is one order and one charge |
| `store:price` | Send the checkout request with a lower price | The server uses its own price or refuses |
| `store:quantity` | Send a quantity of 0, -1 and a very large number | The server refuses each one |
| `store:coupon` | Use a single-use or expired coupon again | It is refused |
| `store:other-order` | Open customer A's order while signed in as customer B, and signed out | Access is refused |
| `store:webhook` | Send a payment notification with a wrong signature, then a valid one twice | The false one is refused, and the repeat changes nothing |
| `store:stock` | Buy the last item, then try to buy it again | Stock goes down once, and the second purchase is refused |
| `store:email` | Read the order email in a test inbox | It arrives with the right order details |
| `store:refund` | Refund a test order | The payment is refunded and the order shows it |

Leave out a check only if the store does not have that feature. If it has the feature but it cannot be tested here, record it as unchecked with the reason.
