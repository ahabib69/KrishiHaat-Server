import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import app from '../src/app';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import {
  adminAccount,
  batchPayload,
  bearer,
  closeTestDB,
  connectTestDB,
  createAccount,
  cropPayload,
  validBuyer,
  validOperator,
} from './helpers';

let adminToken = '';
let operatorToken = '';
let buyerToken = '';
let mangoId = '';

const UNKNOWN_ID = '64b7f0f0f0f0f0f0f0f0f0f0';

beforeAll(async () => {
  await connectTestDB();
  await Crop.init();

  adminToken = await createAccount(adminAccount, { role: 'admin' });
  operatorToken = await createAccount(validOperator, { isVerified: true });
  buyerToken = await createAccount(validBuyer);
});

afterAll(async () => {
  await closeTestDB();
});

describe('POST /api/crops (admin only)', () => {
  it('401 without a token', async () => {
    const response = await request(app).post('/api/crops').send(cropPayload());

    expect(response.status).toBe(401);
  });

  it('403 for a buyer', async () => {
    const response = await request(app).post('/api/crops').set(bearer(buyerToken)).send(cropPayload());

    expect(response.status).toBe(403);
  });

  it('403 for a verified operator', async () => {
    const response = await request(app).post('/api/crops').set(bearer(operatorToken)).send(cropPayload());

    expect(response.status).toBe(403);
    expect(await Crop.countDocuments()).toBe(0);
  });

  it('admin creates a crop', async () => {
    const response = await request(app).post('/api/crops').set(bearer(adminToken)).send(cropPayload());

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.data).toMatchObject({ name: 'Himsagar Mango', category: 'Fruit', isActive: true });

    mangoId = response.body.data._id;
  });

  it('409 for a crop name that already exists', async () => {
    const response = await request(app).post('/api/crops').set(bearer(adminToken)).send(cropPayload());

    expect(response.status).toBe(409);
    expect(response.body.message).toBe('A crop with this name already exists');
  });

  it('409 for the same name written in other letter case', async () => {
    const response = await request(app)
      .post('/api/crops')
      .set(bearer(adminToken))
      .send(cropPayload({ name: '  himsagar MANGO ' }));

    expect(response.status).toBe(409);
    expect(await Crop.countDocuments()).toBe(1);
  });

  it('400 for a category outside the six allowed categories', async () => {
    const response = await request(app)
      .post('/api/crops')
      .set(bearer(adminToken))
      .send(cropPayload({ name: 'Rose', category: 'Flower' }));

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Validation failed');
    expect(response.body.errorSources[0].path).toBe('category');
  });

  it('accepts each of the six categories', async () => {
    const categories = ['Vegetable', 'Rice & Grain', 'Fish', 'Honey & Dairy', 'Spice'];

    for (const category of categories) {
      const response = await request(app)
        .post('/api/crops')
        .set(bearer(adminToken))
        .send(cropPayload({ name: `Sample ${category}`, category }));

      expect(response.status).toBe(201);
    }
  });

  it('400 when required fields are missing', async () => {
    const response = await request(app).post('/api/crops').set(bearer(adminToken)).send({ name: 'Litchi' });

    expect(response.status).toBe(400);
    expect(response.body.errorSources.length).toBeGreaterThan(1);
  });

  it('400 for an image that is not an http(s) URL', async () => {
    const response = await request(app)
      .post('/api/crops')
      .set(bearer(adminToken))
      .send(cropPayload({ name: 'Litchi', image: 'javascript:alert(1)' }));

    expect(response.status).toBe(400);
    expect(response.body.errorSources[0].path).toBe('image');
  });
});

describe('GET /api/crops (public)', () => {
  it('works without a token and sorts by name', async () => {
    const response = await request(app).get('/api/crops');
    const names = response.body.data.map((crop: { name: string }) => crop.name);

    expect(response.status).toBe(200);
    expect(names).toHaveLength(6);
    expect(names).toEqual([...names].sort());
  });
});

describe('PATCH /api/crops/:id (admin only)', () => {
  it('403 for a buyer and an operator', async () => {
    const asBuyer = await request(app).patch(`/api/crops/${mangoId}`).set(bearer(buyerToken)).send({ season: 'x' });
    const asOperator = await request(app)
      .patch(`/api/crops/${mangoId}`)
      .set(bearer(operatorToken))
      .send({ season: 'Winter' });

    expect(asBuyer.status).toBe(403);
    expect(asOperator.status).toBe(403);
  });

  it('admin updates a crop', async () => {
    const response = await request(app)
      .patch(`/api/crops/${mangoId}`)
      .set(bearer(adminToken))
      .send({ season: 'Summer (June)' });

    expect(response.status).toBe(200);
    expect(response.body.data.season).toBe('Summer (June)');
    expect(response.body.data.name).toBe('Himsagar Mango');
  });

  it('saving a crop with its own name is not a duplicate', async () => {
    const response = await request(app)
      .patch(`/api/crops/${mangoId}`)
      .set(bearer(adminToken))
      .send({ name: 'Himsagar Mango' });

    expect(response.status).toBe(200);
  });

  it('409 when renaming to the name of another crop', async () => {
    const response = await request(app)
      .patch(`/api/crops/${mangoId}`)
      .set(bearer(adminToken))
      .send({ name: 'sample fish' });

    expect(response.status).toBe(409);
  });

  it('400 for an empty body, 400 for a broken ID, 404 for an unknown ID', async () => {
    const emptyBody = await request(app).patch(`/api/crops/${mangoId}`).set(bearer(adminToken)).send({});
    const brokenId = await request(app).patch('/api/crops/abc').set(bearer(adminToken)).send({ season: 'Winter' });
    const unknownId = await request(app)
      .patch(`/api/crops/${UNKNOWN_ID}`)
      .set(bearer(adminToken))
      .send({ season: 'Winter' });

    expect(emptyBody.status).toBe(400);
    expect(brokenId.status).toBe(400);
    expect(unknownId.status).toBe(404);
  });

  it('a deactivated crop leaves the public list but stays in the admin list', async () => {
    const fish = await Crop.findOne({ name: 'Sample Fish' }).orFail();

    const response = await request(app)
      .patch(`/api/crops/${fish._id}`)
      .set(bearer(adminToken))
      .send({ isActive: false });
    const publicList = await request(app).get('/api/crops');
    const fullList = await request(app).get('/api/crops?includeInactive=true');

    expect(response.status).toBe(200);
    expect(response.body.data.isActive).toBe(false);
    expect(publicList.body.data).toHaveLength(5);
    expect(fullList.body.data).toHaveLength(6);
  });
});

describe('DELETE /api/crops/:id (admin only)', () => {
  let batchId = '';

  beforeAll(async () => {
    const response = await request(app).post('/api/batches').set(bearer(operatorToken)).send(batchPayload(mangoId));

    batchId = response.body.data._id;
  });

  it('403 for a buyer and an operator', async () => {
    const asBuyer = await request(app).delete(`/api/crops/${mangoId}`).set(bearer(buyerToken));
    const asOperator = await request(app).delete(`/api/crops/${mangoId}`).set(bearer(operatorToken));

    expect(asBuyer.status).toBe(403);
    expect(asOperator.status).toBe(403);
  });

  it('400 when batches use the crop, and the crop stays', async () => {
    const response = await request(app).delete(`/api/crops/${mangoId}`).set(bearer(adminToken));

    expect(response.status).toBe(400);
    expect(response.body.message).toContain('cannot be deleted');
    expect(await Crop.exists({ _id: mangoId })).not.toBeNull();
  });

  it('a crop used by batches can still be deactivated', async () => {
    const response = await request(app)
      .patch(`/api/crops/${mangoId}`)
      .set(bearer(adminToken))
      .send({ isActive: false });

    expect(response.status).toBe(200);
    expect(response.body.data.isActive).toBe(false);
  });

  it('renaming a crop also renames it on its batches', async () => {
    await request(app)
      .patch(`/api/crops/${mangoId}`)
      .set(bearer(adminToken))
      .send({ name: 'Rajshahi Himsagar Mango' });

    const batch = await Batch.findById(batchId).orFail();

    expect(batch.cropName).toBe('Rajshahi Himsagar Mango');
  });

  it('admin deletes a crop that no batch uses', async () => {
    const spice = await Crop.findOne({ name: 'Sample Spice' }).orFail();

    const response = await request(app).delete(`/api/crops/${spice._id}`).set(bearer(adminToken));

    expect(response.status).toBe(200);
    expect(await Crop.exists({ _id: spice._id })).toBeNull();
  });

  it('404 for a crop that does not exist', async () => {
    const response = await request(app).delete(`/api/crops/${UNKNOWN_ID}`).set(bearer(adminToken));

    expect(response.status).toBe(404);
  });
});
