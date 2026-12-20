port module Counter exposing (main)

import Browser
import Html exposing (Html, button, div, span, text)
import Html.Events exposing (onClick)
import Json.Decode as Decode


port attributeChanged : ({ name : String, value : Maybe String } -> msg) -> Sub msg


port countChanged : Int -> Cmd msg


main : Program Decode.Value Model Msg
main =
    Browser.element
        { init = init
        , update = update
        , view = view
        , subscriptions = subscriptions
        }


type alias Model =
    { label : String
    , count : Int
    }


{-| The flags have the attributes of the element, e.g. `{ "label": "Apples", "count": "3" }`
-}
init : Decode.Value -> ( Model, Cmd Msg )
init flags =
    let
        attribute name =
            Decode.decodeValue (Decode.field name (Decode.nullable Decode.string)) flags
                |> Result.toMaybe
                |> Maybe.andThen identity
    in
    ( { label = attribute "label" |> Maybe.withDefault "Count"
      , count = attribute "count" |> Maybe.andThen String.toInt |> Maybe.withDefault 0
      }
    , Cmd.none
    )


type Msg
    = Increment
    | AttributeChanged { name : String, value : Maybe String }


update : Msg -> Model -> ( Model, Cmd Msg )
update msg model =
    case msg of
        Increment ->
            ( { model | count = model.count + 1 }, countChanged (model.count + 1) )

        AttributeChanged { name, value } ->
            case name of
                "label" ->
                    ( { model | label = Maybe.withDefault "Count" value }, Cmd.none )

                "count" ->
                    ( { model | count = value |> Maybe.andThen String.toInt |> Maybe.withDefault model.count }, Cmd.none )

                _ ->
                    ( model, Cmd.none )


view : Model -> Html Msg
view model =
    div []
        [ span [] [ text (model.label ++ ": " ++ String.fromInt model.count) ]
        , button [ onClick Increment ] [ text "+1" ]
        ]


subscriptions : Model -> Sub Msg
subscriptions _ =
    attributeChanged AttributeChanged
