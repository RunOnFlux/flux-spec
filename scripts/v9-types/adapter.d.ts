/**
 * How the v9 schemas are read as types, for scripts/generate-v9-types.mjs. Validation
 * reads the schemas themselves; this only says what type each describes.
 *
 * - A reference is read as a placeholder naming the definition, which the generator
 *   replaces with that definition's type name.
 * - A conditional whose `if` tests one field for fixed values is a union: that field
 *   holding them and the `then` holding, or the field holding any other value it may
 *   hold, or absent.
 * - A conditional that tests anything else (a negation, a pattern, a range) is the
 *   validator's alone: a type cannot state it.
 * - A definition whose conditional branches are references is the union of them.
 * - A nullable array or object is a union with null.
 * - A map's keys are strings: the patterns they follow are the validator's.
 * - A required field holds no `undefined`: a JSON document carries none.
 */
import type { XStatic } from 'typebox/schema';

export type V9Type<S> = Defined<XStatic<Fixed<S>>>;

type Fixed<S> = S extends readonly unknown[] ? { readonly [K in keyof S]: Fixed<S[K]> }
  : S extends { readonly $ref: `#/$defs/${infer R}` }
    ? { readonly allOf: readonly [{ readonly const: `$ref:${R}` }, Fixed<Omit<S, '$ref'>>] }
  : S extends object
    ? FixNode<S, { readonly [K in Exclude<keyof S, 'if' | 'then' | 'else' | 'not' | 'allOf'>]:
        K extends 'propertyNames' ? { readonly type: 'string' } : Fixed<S[K]> } & AllOfPart<S>>
  : S;

type FixNode<S, N> = BranchRefs<S> extends readonly [object, ...object[]] ? { readonly anyOf: Fixed<BranchRefs<S>> }
  : N extends { readonly type: readonly [infer A extends 'array' | 'object', 'null'] }
    ? { readonly anyOf: readonly [Omit<N, 'type'> & { readonly type: A }, { readonly type: 'null' }] }
  : N;

type AllOfPart<S> = S extends { readonly allOf: infer A extends readonly object[] }
  ? { readonly allOf: { readonly [K in keyof A]: Member<S, A[K]> } } : {};

/** One `allOf` member of node S. */
type Member<S, H> = H extends { readonly if: infer I; readonly then: infer T }
  ? ([Tested<I>] extends [never] ? {}
    : Tested<I> extends [infer D extends string, infer C]
      ? { readonly anyOf: readonly [
          { readonly allOf: readonly [Fixed<I>, Fixed<T>, RequiredBy<S, T>] },
          { readonly properties: { readonly [K in D]: Other<PropertyOf<S, K>, C> } }] }
      : {})
  : Fixed<H>;

/** The one field a fixed-value `if` tests, and its condition; never otherwise. */
type Tested<I> = I extends { readonly properties: infer P extends object }
  ? (Exclude<keyof I, 'required' | 'properties'> extends never
    ? (keyof P extends infer D extends string
      ? ([D] extends [never] ? never : IsUnion<D> extends true ? never
        : FixedValue<P[D & keyof P]> extends true ? [D, P[D & keyof P]] : never)
      : never)
    : never)
  : never;

/** Whether a condition on a field tests fixed values: a const, an enum, or one field of an object tested so. */
type FixedValue<C> = C extends { readonly const: string | number | boolean | null } ? (Exclude<keyof C, 'const' | 'type'> extends never ? true : false)
  : C extends { readonly enum: readonly (string | number | boolean | null)[] } ? (Exclude<keyof C, 'enum' | 'type'> extends never ? true : false)
  : C extends { readonly properties: object } ? ([Tested<C>] extends [never] ? false : true)
  : false;

/** The schemas of the fields a `then` requires, from node S's own properties. */
type RequiredBy<S, T> = T extends { readonly required: readonly (infer R)[] }
  ? { readonly properties: { readonly [K in R & string]: Fixed<PropertyOf<S, K>> } }
  : {};

type PropertyOf<S, K> = S extends { readonly properties: infer P } ? (K extends keyof P ? P[K] : {}) : {};

/**
 * The values field schema P may hold that condition C does not: the enum's other values,
 * the other boolean, the object's tested field holding another value; any value where P
 * states no finite set.
 */
type Other<P, C> = C extends { readonly const: infer V }
  ? (P extends { readonly enum: readonly (infer E)[] } ? { readonly const: Exclude<E, V> }
    : P extends { readonly type: 'boolean' } ? { readonly const: V extends true ? false : true }
    : {})
  : C extends { readonly enum: readonly (infer W)[] }
    ? (P extends { readonly enum: readonly (infer E)[] } ? { readonly const: Exclude<E, W> } : {})
  : [Tested<C>] extends [never] ? {}
  : Tested<C> extends [infer D extends string, infer CC]
    ? { readonly properties: { readonly [K in D]: Other<PropertyOf<P, K>, CC> } }
  : {};

type IsUnion<U, C = U> = U extends C ? ([C] extends [U] ? false : true) : never;

/** The references a node's `allOf` conditional branches are. */
type BranchRefs<S> = S extends { readonly allOf: infer A extends readonly object[] } ? RefsOf<A> : [];
type RefsOf<A> = A extends readonly [infer H, ...infer T]
  ? (H extends { readonly then: { readonly $ref: infer R extends string } } ? [{ readonly $ref: R }, ...RefsOf<T>] : RefsOf<T>)
  : [];

type Defined<T> = T extends readonly (infer E)[] ? Defined<E>[]
  : T extends object ? { [K in keyof T]: {} extends Pick<T, K> ? Defined<T[K]> : Defined<Exclude<T[K], undefined>> }
  : T;
