import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import app from '../src/app';
import { Batch } from '../src/modules/batch/batch.model';
import { closeTestDB, connectTestDB, daysFromNow } from './helpers';

type TListedBatch = {
  _id: string;
  title: string;
  cropName: string;
  category: string;
  district: string;
  status: string;
  pricePerKg: number;
  harvestDate: string;
};

// 23 open batches (10 mango, 8 potato, 5 hilsa) and 3 batches that are not open.
// 23 results = pages of 9, 9 and 5.
const makeBatch = (changes: Record<string, unknown>) => ({
  cropId: '64b7f0f0f0f0f0f0f0f0f0f0',
  description: 'A batch that only exists for the listing tests.',
  image: 'https://example.com/images/batch.jpg',
  totalKg: 100,
  availableKg: 100,
  minOrderKg: 5,
  deliveryCharge: 100,
  status: 'open',
  operatorName: 'Karim Mia',
  operatorEmail: 'karim@example.com',
  farmName: 'Karim Mango Garden',
  ...changes,
});

const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

const mangoBatches = numbers(10).map((n) =>
  makeBatch({
    title: `Rajshahi Garden Lot ${n}`,
    cropName: 'Himsagar Mango',
    category: 'Fruit',
    district: 'Rajshahi',
    pricePerKg: 100 + n,
    harvestDate: daysFromNow(40 - n),
  }),
);

const potatoBatches = numbers(8).map((n) =>
  makeBatch({
    title: `Bogura Field Lot ${n}`,
    cropName: 'Potato',
    category: 'Vegetable',
    district: 'Bogura',
    pricePerKg: 20 + n,
    harvestDate: daysFromNow(10 + n),
  }),
);

const hilsaBatches = numbers(5).map((n) =>
  makeBatch({
    title: `Padma Catch ${n} (fresh)`,
    cropName: 'Hilsa',
    category: 'Fish',
    district: 'Chandpur',
    pricePerKg: 1000 + n,
    harvestDate: daysFromNow(n),
  }),
);

const closedBatches = ['dispatched', 'delivered', 'cancelled'].map((status) =>
  makeBatch({
    title: `Closed mango batch (${status})`,
    cropName: 'Himsagar Mango',
    category: 'Fruit',
    district: 'Rajshahi',
    pricePerKg: 1,
    harvestDate: daysFromNow(-1),
    status,
  }),
);

const getList = async (query = '') => {
  const response = await request(app).get(`/api/batches${query}`);

  return { status: response.status, body: response.body, batches: response.body.batches as TListedBatch[] };
};

// Reads every page of a query and returns all batches in order
const getEveryPage = async (query: string) => {
  const all: TListedBatch[] = [];
  const first = await getList(`?${query}`);

  for (let page = 1; page <= first.body.totalPages; page++) {
    const { batches } = await getList(`?${query}&page=${page}`);
    all.push(...batches);
  }

  return all;
};

beforeAll(async () => {
  await connectTestDB();
  await Batch.insertMany([...mangoBatches, ...potatoBatches, ...hilsaBatches, ...closedBatches]);
});

afterAll(async () => {
  await closeTestDB();
});

describe('GET /api/batches - pagination (Challenge 3)', () => {
  it('is public and returns batches, total, page and totalPages', async () => {
    const { status, body } = await getList();

    expect(status).toBe(200);
    expect(Object.keys(body).sort()).toEqual(['batches', 'message', 'page', 'success', 'total', 'totalPages']);
    expect(body).toMatchObject({ success: true, total: 23, page: 1, totalPages: 3 });
  });

  it('page 1 has exactly 9 batches', async () => {
    const { batches } = await getList('?page=1');

    expect(batches).toHaveLength(9);
  });

  it('page 2 has exactly 9 batches and page 3 has the last 5', async () => {
    const pageTwo = await getList('?page=2');
    const pageThree = await getList('?page=3');

    expect(pageTwo.batches).toHaveLength(9);
    expect(pageTwo.body.page).toBe(2);
    expect(pageThree.batches).toHaveLength(5);
    expect(pageThree.body.page).toBe(3);
  });

  it('the three pages together hold all 23 batches with no repeats', async () => {
    const all = await getEveryPage('sort=price-asc');
    const ids = new Set(all.map((batch) => batch._id));

    expect(all).toHaveLength(23);
    expect(ids.size).toBe(23);
  });

  it('a page after the last one is empty but keeps the totals', async () => {
    const { status, body, batches } = await getList('?page=4');

    expect(status).toBe(200);
    expect(batches).toHaveLength(0);
    expect(body).toMatchObject({ total: 23, page: 4, totalPages: 3 });
  });

  it('a broken page number means page 1', async () => {
    for (const page of ['abc', '0', '-2', '1.5']) {
      const { status, body, batches } = await getList(`?page=${page}`);

      expect(status).toBe(200);
      expect(body.page).toBe(1);
      expect(batches).toHaveLength(9);
    }
  });

  it('the client cannot change the page size', async () => {
    const { batches } = await getList('?limit=50&pageSize=50');

    expect(batches).toHaveLength(9);
  });

  it('only open batches are listed', async () => {
    const all = await getEveryPage('sort=price-asc');

    expect(all.every((batch) => batch.status === 'open')).toBe(true);
    expect(all.some((batch) => batch.title.startsWith('Closed'))).toBe(false);
  });

  it("the operator's email is on no page of the public list, with or without filters", async () => {
    const queries = ['', '?page=2', '?page=3', '?search=mango&category=Fruit&district=Rajshahi&sort=price-desc'];

    for (const query of queries) {
      const { body, batches } = await getList(query);

      expect(batches.length).toBeGreaterThan(0);
      expect(batches.every((batch) => !('operatorEmail' in batch))).toBe(true);
      expect(JSON.stringify(body)).not.toContain('karim@example.com');
    }
  });

  it('the farm and the name of the operator are still shown', async () => {
    const { batches } = await getList();

    expect(batches[0]).toMatchObject({ operatorName: 'Karim Mia', farmName: expect.any(String) });
  });
});

describe('GET /api/batches - search and filters (Challenge 1)', () => {
  it('searches by crop name', async () => {
    const { body, batches } = await getList('?search=mango');

    expect(body).toMatchObject({ total: 10, totalPages: 2 });
    expect(batches).toHaveLength(9);
    expect(batches.every((batch) => batch.cropName === 'Himsagar Mango')).toBe(true);
  });

  it('searches by title', async () => {
    const { body, batches } = await getList('?search=field lot');

    expect(body.total).toBe(8);
    expect(batches.every((batch) => batch.title.startsWith('Bogura Field Lot'))).toBe(true);
  });

  it('search ignores letter case', async () => {
    const { body } = await getList('?search=PADMA');

    expect(body.total).toBe(5);
  });

  it('search text is not treated as a regular expression', async () => {
    const withBrackets = await getList(`?search=${encodeURIComponent('(fresh)')}`);
    const wildcard = await getList(`?search=${encodeURIComponent('.*')}`);

    expect(withBrackets.body.total).toBe(5);
    expect(wildcard.body.total).toBe(0);
  });

  it('a search with no match gives an empty list', async () => {
    const { status, body, batches } = await getList('?search=dragonfruit');

    expect(status).toBe(200);
    expect(batches).toEqual([]);
    expect(body).toMatchObject({ total: 0, page: 1, totalPages: 0 });
  });

  it('filters by category', async () => {
    const all = await getEveryPage(`category=${encodeURIComponent('Fruit')}`);
    const vegetables = await getList('?category=Vegetable');

    expect(all).toHaveLength(10);
    expect(all.every((batch) => batch.category === 'Fruit')).toBe(true);
    expect(vegetables.body.total).toBe(8);
  });

  it('filters by district', async () => {
    const { body, batches } = await getList('?district=Chandpur');

    expect(body.total).toBe(5);
    expect(batches.every((batch) => batch.district === 'Chandpur')).toBe(true);
  });

  it('search, category and district work together', async () => {
    const match = await getList('?search=catch&category=Fish&district=Chandpur');
    const noMatch = await getList('?search=catch&category=Fish&district=Bogura');

    expect(match.body.total).toBe(5);
    expect(noMatch.body.total).toBe(0);
  });

  it('pagination follows the filter', async () => {
    const pageTwo = await getList('?category=Fruit&page=2');

    expect(pageTwo.body).toMatchObject({ total: 10, page: 2, totalPages: 2 });
    expect(pageTwo.batches).toHaveLength(1);
  });

  it('400 for an unknown category, district or sort', async () => {
    const badCategory = await getList('?category=Flower');
    const badDistrict = await getList('?district=Kolkata');
    const badSort = await getList('?sort=random');

    expect(badCategory.status).toBe(400);
    expect(badDistrict.status).toBe(400);
    expect(badSort.status).toBe(400);
    expect(badSort.body.success).toBe(false);
  });
});

describe('GET /api/batches - sorting', () => {
  it('price-asc: cheapest first across all pages', async () => {
    const prices = (await getEveryPage('sort=price-asc')).map((batch) => batch.pricePerKg);

    expect(prices[0]).toBe(21);
    expect(prices[22]).toBe(1005);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it('price-desc: most expensive first across all pages', async () => {
    const prices = (await getEveryPage('sort=price-desc')).map((batch) => batch.pricePerKg);

    expect(prices[0]).toBe(1005);
    expect(prices).toEqual([...prices].sort((a, b) => b - a));
  });

  it('harvest-asc: nearest harvest date first across all pages', async () => {
    const dates = (await getEveryPage('sort=harvest-asc')).map((batch) => new Date(batch.harvestDate).getTime());

    expect(dates).toEqual([...dates].sort((a, b) => a - b));
  });

  it('sorting works together with a filter', async () => {
    const { batches } = await getList('?category=Vegetable&sort=price-desc');

    expect(batches.map((batch) => batch.pricePerKg)).toEqual([28, 27, 26, 25, 24, 23, 22, 21]);
  });
});
