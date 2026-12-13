import { isSameIngredient } from "~/utils/ingredient-identity";
import { matchesRecipeIngredient } from "~/utils/recipe-ingredient-match";
import {
  activeHouseholdId,
  canAccessStock,
  prepareStockRemoval,
} from "~/data/services/householdScope";
import { Q } from "@nozbe/watermelondb";
import Stock, { type StockData } from "../models/Stock";
import type IngredientSynonym from "../models/IngredientSynonym";
import { BaseRepository, type PaginationOptions, type SearchOptions } from "./BaseRepository";

// Apply scope before sorting, pagination and counts. Private rows are device-local.
function visibleStock() {
  const householdId = activeHouseholdId();
  const privateStock = Q.where("household_id", null);
  return householdId
    ? Q.or(privateStock, Q.and(Q.where("household_id", householdId), Q.where("quantity", Q.gt(0))))
    : privateStock;
}

export interface StockSearchOptions extends SearchOptions {
  storageType?: string;
  isExpired?: boolean;
  isExpiringSoon?: boolean;
  categoryId?: string;
  synonym?: string;
}

export class StockRepository extends BaseRepository<Stock> {
  constructor() {
    super("stock");
  }

  override async findById(id: string) {
    const row = await super.findById(id);
    return row && canAccessStock(row) ? row : null;
  }

  override async findAll(options: PaginationOptions = {}) {
    return this.applyPagination(this.collection.query(visibleStock()), options).fetch();
  }

  override async count() {
    return this.collection.query(visibleStock()).fetchCount();
  }

  override async delete(id: string) {
    await this.collection.database.write(async () => {
      const row = await this.findById(id);
      if (!row) throw new Error("Stock item not found");
      await this.collection.database.batch([prepareStockRemoval(row, "destroy")]);
    });
  }

  override async deleteRecords(records: Stock[]) {
    if (!records.length) return;
    await this.collection.database.write(async () => {
      if (!records.every(canAccessStock)) throw new Error("Stock item not found");
      await this.collection.database.batch(
        records.map((row) => prepareStockRemoval(row, "destroy"))
      );
    });
  }

  async updateRaw(id: string, data: Partial<Stock> & Record<string, unknown>): Promise<Stock> {
    const stock = await this.findById(id);
    if (!stock) throw new Error("Stock item not found");
    let updates = data;
    if (data.name !== undefined && data.baseIngredientId === undefined) {
      if (!isSameIngredient(stock.name, data.name)) {
        updates = { ...data, baseIngredientId: null };
      }
    }
    return stock.update((record) => {
      for (const key in updates) {
        if (Object.prototype.hasOwnProperty.call(updates, key) && updates[key] !== undefined) {
          (record as unknown as Record<string, unknown>)[key] = updates[key];
        }
      }
      if (updates.baseIngredientId === null) record.clearBaseIngredientReference();
    });
  }

  // Search stock items with filters
  async searchStock(options: StockSearchOptions = {}): Promise<Stock[]> {
    let query = this.collection.query(visibleStock());

    // Text search on name
    if (options.searchTerm) {
      query = this.buildSearchQuery(query, options.searchTerm, ["name"]);
    }

    // Filter by storage type
    if (options.storageType) {
      query = query.extend(Q.where("storage_type", Q.eq(options.storageType)));
    }

    // Apply sorting
    query = this.applySorting(query, options.sortBy || "name", options.sortOrder || "asc");

    // Apply pagination
    if (options.offset) {
      query = query.extend(Q.skip(options.offset));
    }
    if (options.limit) {
      query = query.extend(Q.take(options.limit));
    }

    let items = await query.fetch();

    // Post-process filters that can't be done in SQL
    if (options.isExpired === true) {
      items = items.filter((item) => item.isExpired);
    } else if (options.isExpired === false) {
      items = items.filter((item) => !item.isExpired);
    }

    if (options.isExpiringSoon === true) {
      items = items.filter((item) => item.isExpiringSoon);
    } else if (options.isExpiringSoon === false) {
      items = items.filter((item) => !item.isExpiringSoon);
    }

    return items;
  }

  // Get expired items
  async getExpiredItems(): Promise<Stock[]> {
    const items = await this.findAll();
    return items.filter((item) => item.isExpired);
  }

  // Detect expired waste - finds items that are expired and returns them with metadata
  async detectExpiredWaste(): Promise<
    Array<{
      stock: Stock;
      daysExpired: number;
      estimatedCost?: number;
    }>
  > {
    const items = await this.findAll();
    const now = new Date();

    return items
      .filter((item) => item.isExpired)
      .map((stock) => {
        let daysExpired = 0;
        if (stock.expiryDate) {
          const diffTime = now.getTime() - stock.expiryDate.getTime();
          daysExpired = Math.floor(diffTime / (1000 * 60 * 60 * 24));
        }

        return {
          stock,
          daysExpired,
          estimatedCost: undefined, // Can be calculated if cost data is added to Stock model
        };
      })
      .sort((a, b) => b.daysExpired - a.daysExpired); // Sort by most expired first
  }

  // Get items expiring soon
  async getExpiringSoonItems(days: number = 3): Promise<Stock[]> {
    const now = new Date().getTime();
    const threshold = new Date();
    threshold.setDate(threshold.getDate() + days);

    return await this.collection
      .query(
        visibleStock(),
        Q.and(
          Q.where("expiry_date", Q.notEq(null)),
          Q.where("expiry_date", Q.lte(threshold.getTime())),
          Q.where("expiry_date", Q.gte(now))
        )
      )
      .fetch();
  }

  // Get stock by storage type
  async getStockByStorageType(storageType: string): Promise<Stock[]> {
    return await this.collection
      .query(visibleStock(), Q.where("storage_type", Q.eq(storageType)))
      .fetch();
  }

  // Get all storage types
  async getAllStorageTypes(): Promise<string[]> {
    const items = await this.findAll();
    const types = new Set<string>();

    items.forEach((item) => {
      if (item.storageType) {
        types.add(item.storageType);
      }
    });

    return Array.from(types).sort();
  }

  // Get stock by category (requires StockCategoryRepository)
  async getStockByCategory(categoryId: string): Promise<Stock[]> {
    const stockCategories = await this.collection.database
      .get("stock_category")
      .query(Q.where("category_id", Q.eq(categoryId)))
      .fetch();

    const stockIds = stockCategories.map((sc: any) => sc.stockId);
    if (stockIds.length === 0) return [];

    return await this.collection.query(visibleStock(), Q.where("id", Q.oneOf(stockIds))).fetch();
  }

  // Get stock by synonym (for recipe matching)
  async getStockBySynonym(synonym: string): Promise<Stock[]> {
    const synonyms = await this.collection.database
      .get<IngredientSynonym>("ingredient_synonym")
      .query(Q.where("synonym", Q.eq(synonym.toLowerCase())))
      .fetch();

    const stockIds = synonyms.map((syn: any) => syn.stockId);
    if (stockIds.length === 0) return [];

    return await this.collection.query(visibleStock(), Q.where("id", Q.oneOf(stockIds))).fetch();
  }

  // Find stock by name or synonym (for recipe matching)
  async findByNameOrSynonym(name: string): Promise<Stock[]> {
    // First try exact name match
    const nameMatch = await this.collection
      .query(visibleStock(), Q.where("name", Q.eq(name)))
      .fetch();

    if (nameMatch.length > 0) return nameMatch;

    // Then try synonym match
    return await this.getStockBySynonym(name);
  }

  // Update stock quantity
  async updateQuantity(stockId: string, newQuantity: number): Promise<Stock> {
    return await this.update(stockId, {
      quantity: newQuantity,
    } as Partial<StockData>);
  }

  // Consume stock (reduce quantity)
  async consumeStock(stockId: string, amount: number): Promise<Stock> {
    const stock = await this.findById(stockId);
    if (!stock) {
      throw new Error("Stock item not found");
    }

    const newQuantity = Math.max(0, stock.quantity - amount);
    return await this.updateQuantity(stockId, newQuantity);
  }

  // Add stock (increase quantity)
  async addStock(stockId: string, amount: number): Promise<Stock> {
    const stock = await this.findById(stockId);
    if (!stock) {
      throw new Error("Stock item not found");
    }

    const newQuantity = stock.quantity + amount;
    return await this.updateQuantity(stockId, newQuantity);
  }

  // Check if ingredient is in stock by name or synonym
  async isIngredientInStock(ingredientName: string, minimumQuantity: number = 0): Promise<boolean> {
    const stockItems = await this.findByNameOrSynonym(ingredientName);
    const totalQuantity = stockItems.reduce((sum, item) => sum + item.quantity, 0);
    return totalQuantity > minimumQuantity;
  }

  // Get low stock items (quantity <= threshold)
  async getLowStockItems(threshold: number = 1): Promise<Stock[]> {
    // ⚡ Bolt Performance Optimization:
    // Pushed filtering down to SQLite using Q.lte instead of fetching all items
    // and filtering in-memory. This prevents full table scans and reduces memory
    // overhead from instantiating unnecessary WatermelonDB models across the bridge.
    return await this.collection
      .query(visibleStock(), Q.where("quantity", Q.lte(threshold)))
      .fetch();
  }

  // Create stock with categories and synonyms
  async createStockWithMetadata(
    data: StockData,
    options?: {
      categoryIds?: string[];
      synonyms?: string[];
    }
  ): Promise<Stock> {
    // Use a single database.write() to avoid nested write deadlocks
    return await this.collection.database.write(async () => {
      const stock = await this.createRaw(data as any);

      const batchOps: import("@nozbe/watermelondb").Model[] = [];

      if (options?.categoryIds && options.categoryIds.length > 0) {
        const stockCategoryRepo = this.collection.database.get("stock_category");
        for (const categoryId of options.categoryIds!) {
          batchOps.push(
            stockCategoryRepo.prepareCreate((sc: any) => {
              sc.stockId = stock.id;
              sc.categoryId = categoryId;
            })
          );
        }
      }

      if (options?.synonyms && options.synonyms.length > 0) {
        const synonymRepo = this.collection.database.get<IngredientSynonym>("ingredient_synonym");
        for (const synonym of options.synonyms!) {
          batchOps.push(
            synonymRepo.prepareCreate((syn: IngredientSynonym) => {
              syn.stockId = stock.id;
              syn.synonym = synonym.toLowerCase();
            })
          );
        }
      }

      if (batchOps.length > 0) {
        await this.collection.database.batch(batchOps);
      }

      return stock;
    });
  }

  // Get stock with categories
  async getStockWithCategories(stockId: string): Promise<{
    stock: Stock;
    categories: any[];
  } | null> {
    const stock = await this.findById(stockId);
    if (!stock) return null;

    const stockCategories = await this.collection.database
      .get("stock_category")
      .query(Q.where("stock_id", Q.eq(stockId)))
      .fetch();

    const categoryIds = stockCategories.map((sc: any) => sc.categoryId);
    const categories =
      categoryIds.length > 0
        ? await this.collection.database
            .get("ingredient_category")
            .query(Q.where("id", Q.oneOf(categoryIds)))
            .fetch()
        : [];

    return { stock, categories };
  }

  // Get stock with synonyms
  async getStockWithSynonyms(stockId: string): Promise<{
    stock: Stock;
    synonyms: IngredientSynonym[];
  } | null> {
    const stock = await this.findById(stockId);
    if (!stock) return null;

    const synonyms = await this.collection.database
      .get<IngredientSynonym>("ingredient_synonym")
      .query(Q.where("stock_id", Q.eq(stockId)))
      .fetch();

    return { stock, synonyms };
  }

  /** Two batched reads; raw SQL name filters would discard grammatical/alias matches. */
  async getStocksByNamesOrSynonyms(names: string[]): Promise<
    {
      id: string;
      name: string;
      quantity: number;
      unit: string;
      synonyms: string[];
      baseIngredientId?: string | null;
    }[]
  > {
    if (names.length === 0) return [];
    const stocks = await this.getAllWithSynonyms();
    return stocks.filter((stock) =>
      names.some((name) => matchesRecipeIngredient(stock.name, name, stock.synonyms))
    );
  }

  async getAllWithSynonyms(): Promise<
    {
      id: string;
      name: string;
      quantity: number;
      unit: string;
      synonyms: string[];
      baseIngredientId?: string | null;
    }[]
  > {
    // 1. Fetch all stocks
    const stocks = await this.findAll();

    // 2. Fetch all synonyms
    const synonymCollection =
      this.collection.database.collections.get<IngredientSynonym>("ingredient_synonym");
    const allSynonyms = await synonymCollection.query().fetch();

    // 3. Create a map of stockId -> synonyms[]
    const synonymsMap = new Map<string, string[]>();
    for (const syn of allSynonyms) {
      // Access raw data for speed/safety. Cast to any to access _raw.
      const raw = (syn as IngredientSynonym)._raw as any;
      const stockId = raw.stock_id;
      const val = raw.synonym;

      if (stockId && val) {
        if (!synonymsMap.has(stockId)) {
          synonymsMap.set(stockId, []);
        }
        synonymsMap.get(stockId)?.push(val);
      }
    }

    // 4. Map results
    return stocks.map((stock) => ({
      id: stock.id,
      baseIngredientId: stock.baseIngredientId,
      name: stock.name,
      quantity: stock.quantity,
      unit: stock.unit,
      synonyms: synonymsMap.get(stock.id) || [],
    }));
  }
}
