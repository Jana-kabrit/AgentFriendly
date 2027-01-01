const PRODUCTS = [
  { name: "Laptop Pro 14", price: 1299 },
  { name: "Mechanical Keyboard", price: 149 },
  { name: "Noise-Canceling Headphones", price: 299 },
];

export function searchProducts(query: string): typeof PRODUCTS {
  return PRODUCTS.filter(({ name }) => name.toLowerCase().includes(query.toLowerCase()));
}
