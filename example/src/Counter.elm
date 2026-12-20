port module Counter exposing (main)

import Browser
import Html exposing (Html, button, div, span, text)
import Html.Events exposing (onClick)
import Json.Decode as Decode


port attributeChanged : ({ name : String, value : Maybe String } -> msg) -> Sub msg


port propsChanged : (Decode.Value -> msg) -> Sub msg


port connectedChanged : (Bool -> msg) -> Sub msg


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
    , step : Int
    , connected : Bool
    }


{-| The flags have the attributes of the element, e.g. `{ "label": "Apples", "count": "3" }`, and the fields of its
props, e.g. `{ "step": 5 }`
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
      , step = decodeStep flags |> Maybe.withDefault 1
      , connected = True
      }
    , Cmd.none
    )


decodeStep : Decode.Value -> Maybe Int
decodeStep =
    Decode.decodeValue (Decode.field "step" Decode.int) >> Result.toMaybe


type Msg
    = Increment
    | AttributeChanged { name : String, value : Maybe String }
    | PropsChanged Decode.Value
    | ConnectedChanged Bool


update : Msg -> Model -> ( Model, Cmd Msg )
update msg model =
    case msg of
        Increment ->
            ( { model | count = model.count + model.step }, countChanged (model.count + model.step) )

        AttributeChanged { name, value } ->
            case name of
                "label" ->
                    ( { model | label = Maybe.withDefault "Count" value }, Cmd.none )

                "count" ->
                    ( { model | count = value |> Maybe.andThen String.toInt |> Maybe.withDefault model.count }, Cmd.none )

                _ ->
                    ( model, Cmd.none )

        PropsChanged props ->
            ( { model | step = decodeStep props |> Maybe.withDefault model.step }, Cmd.none )

        ConnectedChanged connected ->
            ( { model | connected = connected }, Cmd.none )


view : Model -> Html Msg
view model =
    div []
        [ span [] [ text (model.label ++ ": " ++ String.fromInt model.count) ]
        , button [ onClick Increment ] [ text ("+" ++ String.fromInt model.step) ]
        ]


subscriptions : Model -> Sub Msg
subscriptions model =
    if model.connected then
        Sub.batch
            [ attributeChanged AttributeChanged
            , propsChanged PropsChanged
            , connectedChanged ConnectedChanged
            ]

    else
        -- Out of the page, nothing keeps the program running but waiting to come back
        connectedChanged ConnectedChanged
