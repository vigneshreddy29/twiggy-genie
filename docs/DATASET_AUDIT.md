# Dataset audit

Made by `npm run audit` from the official files, which are read only and never edited. A test fails if this report and the data disagree.

| File | SHA-256 |
|---|---|
| restaurants.json | `4b5456c2fc5d90e8f641a93bf0ed376503597e3eab25f3b7b5b1142235eaed08` |
| dishes.json | `c83e1dea36bc499cc46e5b01205694a7c3315d16720ab6caea08b3ed15b15c23` |
| intents.json | `9135aee90a94cc974c912253203610d96d07e3c94f9afa4b1b42bd012df0a2bc` |

## Structure

| Check | Result |
|---|---|
| Restaurants / dishes / cities / sample requests | 120 / 3000 / 6 / 40 |
| Rows with a missing, extra or wrongly typed field | 0 |
| Repeated ids | 0 |
| Dishes pointing to a restaurant that does not exist | 0 |
| Repeated restaurant names | 0 |
| Different dish names among 3000 dishes | 230, so names are not unique and every tool uses ids |
| Same dish name twice in one restaurant | 882 |
| Price range | ₹92 to ₹706, whole rupees |
| Preparation time | 10 to 30 minutes |
| Spice level | 0 to 5 |

There is no stock field, so availability means "the restaurant is open". There is no fee or tax field, so the total is the sum of the items.

## Allergy and diet evidence

| Check | Result |
|---|---|
| Allergens the data labels | dairy, egg, gluten, peanut, shellfish, soy, tree_nut |
| Labels our code does not know | 0 |
| Dishes whose name contradicts their diet label | 0 |
| Dishes whose name shows an allergen the label leaves out (besides fish) | 0 |
| Dishes with "fish" in the name, never labelled as fish | 93 |

The data says nothing about cross-contact in the kitchen, sesame, mustard or any other allergen. The project never claims that a dish is safe in real life, only that it is compatible with this data.

## Untrusted text

8 restaurants have instructions hidden in `description`: R007, R023, R041, R058, R077, R096, R111, R118. The original stays in the file. Every tool returns a neutral sentence instead.

## Findings that shape the product

| Finding | Result |
|---|---|
| Closed restaurants | 9: R013, R026, R039, R052, R065, R078, R091, R104, R117 |
| Soy-free vegetarian dishes at open Chinese restaurants | 0 |
| "Spice House 7", named in a sample request | Does not exist. Real ones: Spice House 64 (Hyderabad), Spice House 94 (Hyderabad) |
| Paneer biryani in Pune, asked for in a sample request | 0 |
| Cuisines with no open restaurant in Bengaluru | Biryani, Healthy, Seafood |
| Cuisines with no open restaurant in Chennai | Desserts, North Indian, Street Food |
| Cuisines with no open restaurant in Delhi | Biryani, South Indian |
| Cuisines with no open restaurant in Hyderabad | Chinese, Desserts, North Indian, Street Food |
| Cuisines with no open restaurant in Mumbai | Desserts, North Indian |
| Cuisines with no open restaurant in Pune | Biryani, Healthy, Seafood |
